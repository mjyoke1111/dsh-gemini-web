package app

import (
	"bytes"
	"encoding/json"
	"net/http"
	"strconv"
	"sync"
	"unicode/utf8"
)

const maxPooledSSEBufCap = 64 * 1024

var sseBufPool = sync.Pool{
	New: func() interface{} {
		b := new(bytes.Buffer)
		b.Grow(512)
		return b
	},
}

func acquireSSEBuf() *bytes.Buffer {
	b := sseBufPool.Get().(*bytes.Buffer)
	b.Reset()
	return b
}

func releaseSSEBuf(b *bytes.Buffer) {
	if b.Cap() <= maxPooledSSEBufCap {
		b.Reset()
		sseBufPool.Put(b)
	}
}

var (
	sseRoleDeltaSuffix     = []byte(`{"role":"assistant"},"finish_reason":null}]}` + "\n\n")
	sseEmptyDeltaMid       = []byte(`{},"finish_reason":`)
	sseFinishSuffix        = []byte(`}]}` + "\n\n")
	sseContentPrefix       = []byte(`{"content":`)
	sseReasoningPrefix     = []byte(`{"reasoning_content":`)
	sseNullFinishSuffix    = []byte(`},"finish_reason":null}]}` + "\n\n")
	sseDoneFrame           = []byte("data: [DONE]\n\n")
	ssePingFrame           = []byte(": ping\n\n")
)

// appendJSONString writes s as a JSON string literal matching encoding/json escaping
// (including HTML-safe <, >, & and JS line separators U+2028/U+2029) without heap allocations.
func appendJSONString(b *bytes.Buffer, s string) {
	const hexDigits = "0123456789abcdef"
	b.WriteByte('"')
	start := 0
	for i := 0; i < len(s); {
		c := s[i]
		if c < utf8.RuneSelf {
			if c >= 0x20 && c != '"' && c != '\\' && c != '<' && c != '>' && c != '&' {
				i++
				continue
			}
			if start < i {
				b.WriteString(s[start:i])
			}
			switch c {
			case '"', '\\':
				b.WriteByte('\\')
				b.WriteByte(c)
			case '\n':
				b.WriteString(`\n`)
			case '\r':
				b.WriteString(`\r`)
			case '\t':
				b.WriteString(`\t`)
			default:
				b.WriteString(`\u00`)
				b.WriteByte(hexDigits[c>>4])
				b.WriteByte(hexDigits[c&0x0f])
			}
			i++
			start = i
			continue
		}
		r, size := utf8.DecodeRuneInString(s[i:])
		if r == utf8.RuneError && size == 1 {
			if start < i {
				b.WriteString(s[start:i])
			}
			b.WriteString(`\ufffd`)
			i += size
			start = i
			continue
		}
		if r == '\u2028' || r == '\u2029' {
			if start < i {
				b.WriteString(s[start:i])
			}
			b.WriteString(`\u202`)
			b.WriteByte(hexDigits[r&0x0f])
			i += size
			start = i
			continue
		}
		i += size
	}
	if start < len(s) {
		b.WriteString(s[start:])
	}
	b.WriteByte('"')
}

// sseWriter 把 chat.completion.chunk 按 OpenAI 规范的顺序写出去：
// 先 delta{role} → 若干 delta{content} → delta{} + finish_reason → 可选 usage → [DONE]。
//
// header 是懒发的：第一次真要写 chunk 时才 WriteHeader(200)。这样上游在出第一个
// 字之前就失败的话，还能退回正常的 502 JSON，而不是留给客户端半个流。
type sseWriter struct {
	w             http.ResponseWriter
	flusher       http.Flusher
	id            string
	created       int64
	model         string
	started       bool
	deltaPrefix   []byte
	envelopeStart []byte
}

func newSSEWriter(w http.ResponseWriter, id string, created int64, model string) *sseWriter {
	f, _ := w.(http.Flusher)

	var env bytes.Buffer
	env.Grow(128 + len(id) + len(model))
	env.WriteString(`data: {"id":`)
	appendJSONString(&env, id)
	env.WriteString(`,"object":"chat.completion.chunk","created":`)
	env.WriteString(strconv.FormatInt(created, 10))
	env.WriteString(`,"model":`)
	appendJSONString(&env, model)
	envelopeStart := append([]byte(nil), env.Bytes()...)

	env.WriteString(`,"choices":[{"index":0,"delta":`)
	deltaPrefix := append([]byte(nil), env.Bytes()...)

	return &sseWriter{
		w:             w,
		flusher:       f,
		id:            id,
		created:       created,
		model:         model,
		deltaPrefix:   deltaPrefix,
		envelopeStart: envelopeStart,
	}
}

func (s *sseWriter) Started() bool { return s.started }

func (s *sseWriter) writeAndFlush(b []byte) {
	_, _ = s.w.Write(b)
	if s.flusher != nil {
		s.flusher.Flush()
	}
}

// start 发送 SSE 响应头和首个 delta{"role":"assistant"} chunk。幂等。
func (s *sseWriter) start() {
	if s.started {
		return
	}
	s.started = true
	s.w.Header().Set("Content-Type", "text/event-stream")
	s.w.Header().Set("Cache-Control", "no-cache")
	s.w.Header().Set("Connection", "keep-alive")
	// 关掉反代（nginx 等）对 SSE 的整体缓冲：不发这个头，客户端直连能看到流式，
	// 但一旦经过反代就会被攒成一坨一次性下发（Dify 那种接法就是这么变非流式的）。
	s.w.Header().Set("X-Accel-Buffering", "no")
	s.w.Header().Set("Access-Control-Allow-Origin", "*")
	s.w.WriteHeader(200)

	buf := acquireSSEBuf()
	buf.Write(s.deltaPrefix)
	buf.Write(sseRoleDeltaSuffix)
	s.writeAndFlush(buf.Bytes())
	releaseSSEBuf(buf)
}

// SendReasoning 推思考链增量。上游先把思考链推完才开始推正文，所以客户端会
// 先看到「思考过程」再看到答案，跟网页端的观感一致。
func (s *sseWriter) SendReasoning(delta string) {
	if delta == "" {
		return
	}
	s.start()
	buf := acquireSSEBuf()
	buf.Write(s.deltaPrefix)
	buf.Write(sseReasoningPrefix)
	appendJSONString(buf, delta)
	buf.Write(sseNullFinishSuffix)
	s.writeAndFlush(buf.Bytes())
	releaseSSEBuf(buf)
}

// SendContent 发一段正文增量，供 streamGenerate 的 onDelta 回调直接使用。
func (s *sseWriter) SendContent(delta string) {
	if delta == "" {
		return
	}
	s.start()
	buf := acquireSSEBuf()
	buf.Write(s.deltaPrefix)
	buf.Write(sseContentPrefix)
	appendJSONString(buf, delta)
	buf.Write(sseNullFinishSuffix)
	s.writeAndFlush(buf.Bytes())
	releaseSSEBuf(buf)
}

func (s *sseWriter) SendToolCalls(tcs []ToolCall) {
	s.start()
	// 流式 delta 里每个 tool_call 必须带 index，客户端靠它把分片的 tool_call 拼起来
	// （OpenAI 流式规范要求）。ToolCall 结构本身没有 index，这里按顺序补上。
	buf := acquireSSEBuf()
	buf.Write(s.deltaPrefix)
	buf.WriteString(`{"tool_calls":[`)
	for i, tc := range tcs {
		if i > 0 {
			buf.WriteByte(',')
		}
		buf.WriteString(`{"index":`)
		buf.WriteString(strconv.Itoa(i))
		buf.WriteString(`,"id":`)
		appendJSONString(buf, tc.ID)
		buf.WriteString(`,"type":`)
		appendJSONString(buf, tc.Type)
		buf.WriteString(`,"function":{"name":`)
		appendJSONString(buf, tc.Function.Name)
		buf.WriteString(`,"arguments":`)
		appendJSONString(buf, tc.Function.Arguments)
		buf.WriteString(`}}`)
	}
	buf.WriteString(`]`)
	buf.Write(sseNullFinishSuffix)
	s.writeAndFlush(buf.Bytes())
	releaseSSEBuf(buf)
}

// Finish 收尾：空 delta + finish_reason，可选 usage chunk，最后 [DONE]。
func (s *sseWriter) Finish(reason string, usage map[string]int) {
	s.start()
	buf := acquireSSEBuf()
	buf.Write(s.deltaPrefix)
	buf.Write(sseEmptyDeltaMid)
	appendJSONString(buf, reason)
	buf.Write(sseFinishSuffix)
	if usage != nil {
		// OpenAI 的 usage chunk：choices 为空数组
		if ub, err := json.Marshal(usage); err == nil {
			buf.Write(s.envelopeStart)
			buf.WriteString(`,"choices":[],"usage":`)
			buf.Write(ub)
			buf.WriteString("}\n\n")
		}
	}
	buf.Write(sseDoneFrame)
	s.writeAndFlush(buf.Bytes())
	releaseSSEBuf(buf)
}

// Fail 在已经开流之后出错时用：发一个带 error 的 chunk 再收尾。
// 此时 HTTP 状态码已经是 200，改不了了。
func (s *sseWriter) Fail(err error) {
	s.start()
	buf := acquireSSEBuf()
	buf.Write(s.envelopeStart)
	buf.WriteString(`,"choices":[],"error":{"message":`)
	appendJSONString(buf, err.Error())
	buf.WriteString(`,"type":"upstream_error"}}` + "\n\n")
	buf.Write(sseDoneFrame)
	s.writeAndFlush(buf.Bytes())
	releaseSSEBuf(buf)
}

// Ping 发一行 SSE 注释（": ping"）保活，见 keepalive.go。按 SSE 规范冒号开头的行
// 客户端一律忽略；还没开流时先开流（发响应头和 role chunk）。
func (s *sseWriter) Ping() {
	s.start()
	s.writeAndFlush(ssePingFrame)
}
