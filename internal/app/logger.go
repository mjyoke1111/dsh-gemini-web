package app

import (
	"regexp"
	"strings"
	"sync"
	"time"
)

// LogEntry represents a single structured log line.
type LogEntry struct {
	ID        int64     `json:"id"`
	Timestamp time.Time `json:"ts"`
	TimeStr   string    `json:"time"`
	Level     string    `json:"level"`  // INFO, WARN, ERROR
	Source    string    `json:"source"` // scheduler, cookie, rotate, bl, context, conv, media, vision, db, config, general
	Message   string    `json:"message"`
	Raw       string    `json:"raw"`
}

// LogRingBuffer stores the last N log entries in an O(1) fixed-size ring without slice shifts.
type LogRingBuffer struct {
	mu       sync.RWMutex
	capacity int
	entries  []LogEntry
	head     int // index of oldest entry
	count    int // current number of entries (<= capacity)
	nextID   int64
}

// Global log buffer with a default capacity of 1000 lines.
var globalLogBuffer = newLogRingBuffer(1000)

func newLogRingBuffer(capacity int) *LogRingBuffer {
	if capacity <= 0 {
		capacity = 1000
	}
	return &LogRingBuffer{
		capacity: capacity,
		entries:  make([]LogEntry, capacity),
		nextID:   1,
	}
}

var tagRegexp = regexp.MustCompile(`^\[([a-zA-Z0-9_\-]+)\]\s*(.*)$`)

// 状态码只认独立的数字：消息里常有字节数、账号编号（"发 1500 字节"、"账号 #401"），
// 按子串匹配会把它们判成错误。前后不能紧挨数字，也不能是 # 后面的编号。
var (
	logHTTPErrRe = regexp.MustCompile(`(^|[^0-9#])(401|403|5\d\d)([^0-9]|$)`)
	log429Re     = regexp.MustCompile(`(^|[^0-9#])429([^0-9]|$)`)
)

var sensitiveCookieKeys = []string{
	"__Secure-1PSIDTS",
	"__Secure-1PAPISID",
	"__Secure-1PSIDCC",
	"__Secure-1PSID",
	"__Secure-3PSIDTS",
	"__Secure-3PAPISID",
	"__Secure-3PSIDCC",
	"__Secure-3PSID",
	"SAPISID",
	"APISID",
	"SIDCC",
	"HSID",
	"SSID",
	"OSID",
	"SID",
}

func isLogIdentByte(b byte) bool {
	return (b >= 'a' && b <= 'z') || (b >= 'A' && b <= 'Z') || (b >= '0' && b <= '9') || b == '_' || b == '-'
}

func isLogValueStop(b byte) bool {
	switch b {
	case ';', ' ', '\t', '\r', '\n', '"', '\'', ',', ')', ']', '}':
		return true
	}
	return false
}

// redactSensitiveLog scrubs Google session cookies, SAPISIDHASH headers, Bearer tokens,
// and sk- API keys from log lines before they hit stderr or /admin/api/logs.
func redactSensitiveLog(s string) string {
	n := len(s)
	if n == 0 {
		return s
	}
	var sb strings.Builder
	copyFrom := 0
	for i := 0; i < n; {
		prevOK := i == 0 || !isLogIdentByte(s[i-1])
		if prevOK {
			// SAPISIDHASH <ts>_<hex>
			if i+12 < n && strings.EqualFold(s[i:i+11], "SAPISIDHASH") && s[i+11] == ' ' {
				valStart := i + 12
				end := valStart
				for end < n && !isLogValueStop(s[end]) {
					end++
				}
				if end > valStart {
					sb.WriteString(s[copyFrom:valStart])
					sb.WriteString("[REDACTED]")
					i = end
					copyFrom = i
					continue
				}
			}
			// Bearer <token>
			if i+7 < n && strings.EqualFold(s[i:i+6], "Bearer") && s[i+6] == ' ' {
				valStart := i + 7
				for valStart < n && s[valStart] == ' ' {
					valStart++
				}
				end := valStart
				for end < n && !isLogValueStop(s[end]) {
					end++
				}
				if end > valStart {
					sb.WriteString(s[copyFrom:valStart])
					sb.WriteString("[REDACTED]")
					i = end
					copyFrom = i
					continue
				}
			}
			// sk-<secret>
			if i+11 <= n && s[i:i+3] == "sk-" {
				end := i + 3
				for end < n && isLogIdentByte(s[end]) {
					end++
				}
				if end-(i+3) >= 8 {
					sb.WriteString(s[copyFrom:i])
					sb.WriteString("sk-[REDACTED]")
					i = end
					copyFrom = i
					continue
				}
			}
			// Sensitive Google cookies (key=value)
			matched := false
			for _, key := range sensitiveCookieKeys {
				kl := len(key)
				if i+kl < n && s[i+kl] == '=' && s[i:i+kl] == key {
					valStart := i + kl + 1
					end := valStart
					for end < n && !isLogValueStop(s[end]) {
						end++
					}
					if end > valStart {
						sb.WriteString(s[copyFrom:valStart])
						sb.WriteString("[REDACTED]")
						i = end
						copyFrom = i
						matched = true
						break
					}
				}
			}
			if matched {
				continue
			}
		}
		i++
	}
	if copyFrom == 0 {
		return s
	}
	sb.WriteString(s[copyFrom:])
	return sb.String()
}

// parseLogMeta classifies source and level from the message string.
func parseLogMeta(msg string) (source, level, cleanMsg string) {
	cleanMsg = strings.TrimSpace(msg)
	source = "general"
	level = "INFO"

	// Extract [tag] if present at the start of cleanMsg
	if m := tagRegexp.FindStringSubmatch(cleanMsg); len(m) == 3 {
		source = strings.ToLower(m[1])
		cleanMsg = strings.TrimSpace(m[2])
	}

	lower := strings.ToLower(cleanMsg)
	// Determine level
	if strings.Contains(lower, "failed") ||
		strings.Contains(lower, "failure") ||
		strings.Contains(lower, "error") ||
		strings.Contains(lower, "fail") ||
		strings.Contains(lower, "失败") ||
		strings.Contains(lower, "被风控") ||
		logHTTPErrRe.MatchString(cleanMsg) ||
		strings.Contains(lower, "panic") ||
		strings.Contains(lower, "拒绝") {
		level = "ERROR"
	} else if strings.Contains(lower, "warn") ||
		log429Re.MatchString(cleanMsg) ||
		strings.Contains(lower, "限流") ||
		strings.Contains(lower, "retry") ||
		strings.Contains(lower, "重试") ||
		strings.Contains(lower, "跳过") ||
		strings.Contains(lower, "cooldown") {
		level = "WARN"
	}

	return source, level, cleanMsg
}

// Add appends a new entry to the circular buffer in O(1) time.
func (b *LogRingBuffer) Add(now time.Time, msg, raw string) {
	safeMsg := redactSensitiveLog(msg)
	safeRaw := redactSensitiveLog(raw)
	source, level, cleanMsg := parseLogMeta(safeMsg)

	b.mu.Lock()
	defer b.mu.Unlock()

	entry := LogEntry{
		ID:        b.nextID,
		Timestamp: now,
		TimeStr:   now.Format("15:04:05"),
		Level:     level,
		Source:    source,
		Message:   cleanMsg,
		Raw:       safeRaw,
	}
	b.nextID++

	if b.count < b.capacity {
		idx := (b.head + b.count) % b.capacity
		b.entries[idx] = entry
		b.count++
	} else {
		b.entries[b.head] = entry
		b.head = (b.head + 1) % b.capacity
	}
}

// LogFilter defines filtering options for querying logs.
type LogFilter struct {
	Tail    int
	SinceID int64
	Source  string
	Level   string
	Query   string
}

// Query returns entries matching the given filter in oldest-to-newest order.
func (b *LogRingBuffer) Query(f LogFilter) []LogEntry {
	b.mu.RLock()
	defer b.mu.RUnlock()

	tail := f.Tail
	if tail <= 0 {
		tail = 100
	}
	if tail > b.capacity {
		tail = b.capacity
	}

	sourceFilter := strings.ToLower(strings.TrimSpace(f.Source))
	levelFilter := strings.ToUpper(strings.TrimSpace(f.Level))
	qFilter := strings.ToLower(strings.TrimSpace(f.Query))

	var matched []LogEntry
	for i := 0; i < b.count; i++ {
		entry := b.entries[(b.head+i)%b.capacity]
		if f.SinceID > 0 && entry.ID <= f.SinceID {
			continue
		}
		if sourceFilter != "" && !strings.EqualFold(entry.Source, sourceFilter) {
			continue
		}
		if levelFilter != "" && entry.Level != levelFilter {
			continue
		}
		if qFilter != "" {
			if !strings.Contains(strings.ToLower(entry.Message), qFilter) &&
				!strings.Contains(strings.ToLower(entry.Raw), qFilter) &&
				!strings.Contains(strings.ToLower(entry.Source), qFilter) {
				continue
			}
		}
		matched = append(matched, entry)
	}

	if len(matched) > tail {
		matched = matched[len(matched)-tail:]
	}

	return matched
}

// Clear resets the log buffer and releases references for GC.
func (b *LogRingBuffer) Clear() {
	b.mu.Lock()
	defer b.mu.Unlock()
	for i := range b.entries {
		b.entries[i] = LogEntry{}
	}
	b.head = 0
	b.count = 0
}
