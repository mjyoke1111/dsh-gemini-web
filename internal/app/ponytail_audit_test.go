package app

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestLogRedactionAndCircularRing(t *testing.T) {
	raw := "[cookie] err __Secure-1PSID=abc123SECRET; SAPISID=sapi999; OSID=osid888 Authorization: Bearer my_secret_tok SAPISIDHASH 1700_deadbeef01 key=sk-liveSecret123456"
	red := redactSensitiveLog(raw)
	for _, secret := range []string{"abc123SECRET", "sapi999", "osid888", "my_secret_tok", "1700_deadbeef01", "liveSecret123456"} {
		if strings.Contains(red, secret) {
			t.Fatalf("secret %q leaked into redacted log: %s", secret, red)
		}
	}
	if !strings.Contains(red, "__Secure-1PSID=[REDACTED]") || !strings.Contains(red, "Bearer [REDACTED]") || !strings.Contains(red, "sk-[REDACTED]") {
		t.Fatalf("unexpected redaction output: %s", red)
	}

	// Non-secret mentions of cookie names must remain untouched.
	benign := "[rotate] 账号 #6 刷新了 SIDCC 和 1PSIDTS"
	if got := redactSensitiveLog(benign); got != benign {
		t.Fatalf("benign log mangled: got %q want %q", got, benign)
	}

	// Verify O(1) ring wrap-around preserves exact chronological ID order.
	buf := newLogRingBuffer(4)
	now := time.Now()
	for i := 1; i <= 11; i++ {
		buf.Add(now, fmt.Sprintf("[cookie] line %d __Secure-1PSID=tok%d", i, i), fmt.Sprintf("[12:00:00] line %d __Secure-1PSID=tok%d", i, i))
	}
	entries := buf.Query(LogFilter{Tail: 10})
	if len(entries) != 4 {
		t.Fatalf("expected 4 entries, got %d", len(entries))
	}
	for i, wantID := range []int64{8, 9, 10, 11} {
		if entries[i].ID != wantID {
			t.Fatalf("entry[%d].ID = %d, want %d", i, entries[i].ID, wantID)
		}
		if strings.Contains(entries[i].Message, "tok") || strings.Contains(entries[i].Raw, "tok") {
			t.Fatalf("entry[%d] leaked cookie token: %+v", i, entries[i])
		}
	}
	buf.Clear()
	if got := buf.Query(LogFilter{Tail: 10}); len(got) != 0 {
		t.Fatalf("expected 0 entries after Clear, got %d", len(got))
	}
}

func TestPruneTimestampsCompaction(t *testing.T) {
	ts := make([]int64, 0, 512)
	for i := int64(1); i <= 400; i++ {
		ts = append(ts, i)
	}
	pruned := pruneTimestamps(ts, 395)
	if len(pruned) != 6 {
		t.Fatalf("expected 6 live timestamps, got %d", len(pruned))
	}
	if pruned[0] != 395 || pruned[5] != 400 {
		t.Fatalf("unexpected timestamps: %v", pruned)
	}
	if cap(pruned) > 128 {
		t.Fatalf("expected backing array to shrink after heavy prune, cap=%d", cap(pruned))
	}
}

func TestMergeSetCookieDeterministicOrder(t *testing.T) {
	base := "SID=1; SAPISID=2"
	sc := []string{
		"__Secure-3PSIDCC=z; Path=/",
		"__Secure-1PSIDCC=a; Path=/",
		"NID=m; Path=/",
	}
	first := mergeSetCookie(base, sc)
	for i := 0; i < 20; i++ {
		if got := mergeSetCookie(base, sc); got != first {
			t.Fatalf("mergeSetCookie non-deterministic:\nfirst: %s\ngot:   %s", first, got)
		}
	}
	want := "SID=1; SAPISID=2; NID=m; __Secure-1PSIDCC=a; __Secure-3PSIDCC=z"
	if first != want {
		t.Fatalf("mergeSetCookie = %q, want %q", first, want)
	}
}

func TestSSEWriter_OutputParity(t *testing.T) {
	rec := httptest.NewRecorder()
	sw := newSSEWriter(rec, "chatcmpl-test", 1700000000, "gemini-4-carbon")
	sw.SendReasoning("Thinking \"hard\"\n<tag>&\u2028ok")
	sw.SendContent("Hello 世界\\n\t\"quoted\"")
	sw.SendToolCalls([]ToolCall{
		{ID: "call_1", Type: "function", Function: ToolCallFunction{Name: "lookup", Arguments: `{"q":"a&b"}`}},
	})
	sw.Finish("tool_calls", map[string]int{"prompt_tokens": 10, "completion_tokens": 5, "total_tokens": 15})

	body := rec.Body.String()
	lines := strings.Split(strings.TrimSpace(body), "\n\n")
	if len(lines) != 7 {
		t.Fatalf("expected 7 SSE frames, got %d:\n%s", len(lines), body)
	}
	if lines[6] != "data: [DONE]" {
		t.Fatalf("expected final [DONE] frame, got %q", lines[6])
	}
	for idx := 0; idx < 6; idx++ {
		raw := strings.TrimPrefix(lines[idx], "data: ")
		var obj map[string]interface{}
		if err := json.Unmarshal([]byte(raw), &obj); err != nil {
			t.Fatalf("frame %d invalid JSON (%v): %s", idx, err, raw)
		}
		if obj["id"] != "chatcmpl-test" || obj["model"] != "gemini-4-carbon" {
			t.Fatalf("frame %d envelope mismatch: %+v", idx, obj)
		}
	}

	// Verify Fail frame is also valid JSON + [DONE]
	recFail := httptest.NewRecorder()
	swFail := newSSEWriter(recFail, "chatcmpl-fail", 1700000001, "gemini-4-neon")
	swFail.Fail(errors.New(`boom "quoted" & <xml>`))
	failFrames := strings.Split(strings.TrimSpace(recFail.Body.String()), "\n\n")
	if len(failFrames) != 3 || failFrames[2] != "data: [DONE]" {
		t.Fatalf("unexpected Fail frames: %v", failFrames)
	}
	var failObj map[string]interface{}
	if err := json.Unmarshal([]byte(strings.TrimPrefix(failFrames[1], "data: ")), &failObj); err != nil {
		t.Fatalf("Fail frame invalid JSON: %v", err)
	}
}

type discardResponseWriter struct {
	header http.Header
}

func (d *discardResponseWriter) Header() http.Header         { return d.header }
func (d *discardResponseWriter) Write(p []byte) (int, error) { return io.Discard.Write(p) }
func (d *discardResponseWriter) WriteHeader(int)             {}

func BenchmarkSSEWriter_PooledZeroAlloc(b *testing.B) {
	w := &discardResponseWriter{header: make(http.Header)}
	sw := newSSEWriter(w, "chatcmpl-bench", 1700000000, "gemini-4-carbon")
	sw.start()
	delta := "Streaming token chunk with UTF-8 中文 and \"quotes\" & punctuation."
	b.ReportAllocs()
	b.ResetTimer()
	for i := 0; i < b.N; i++ {
		sw.SendContent(delta)
	}
}

func BenchmarkSSEWriter_LegacyMapMarshal(b *testing.B) {
	w := &discardResponseWriter{header: make(http.Header)}
	delta := "Streaming token chunk with UTF-8 中文 and \"quotes\" & punctuation."
	b.ReportAllocs()
	b.ResetTimer()
	for i := 0; i < b.N; i++ {
		c := map[string]interface{}{
			"id":      "chatcmpl-bench",
			"object":  "chat.completion.chunk",
			"created": int64(1700000000),
			"model":   "gemini-4-carbon",
			"choices": []map[string]interface{}{{
				"index":         0,
				"delta":         map[string]interface{}{"content": delta},
				"finish_reason": nil,
			}},
		}
		raw, _ := json.Marshal(c)
		_, _ = fmt.Fprintf(w, "data: %s\n\n", raw)
	}
}
