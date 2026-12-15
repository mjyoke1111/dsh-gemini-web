//! High-throughput zero-dependency Rust engine for dsh-gemini-web:
//! - Single-pass OpenAI SSE stream telemetry & text parser
//! - Multi-format Google cookie parser (Cookie header, cURL, JSON array / partial JSON,
//!   Playwright storageState, JSON KV map, Netscape cookies.txt)
//! - Single-pass sensitive cookie / SAPISIDHASH / Bearer / API-key log redactor
//! - Fast UTF-8 CJK + Latin BPE-aware token estimator

use std::collections::HashMap;

pub const IMPORTANT_COOKIE_KEYS: &[&str] = &[
    "SID",
    "HSID",
    "SSID",
    "APISID",
    "SAPISID",
    "__Secure-1PSID",
    "__Secure-1PSIDTS",
    "__Secure-1PAPISID",
    "__Secure-1PSIDCC",
    "OSID",
];



#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct SseStreamSummary {
    pub event_count: u32,
    pub content_bytes: u32,
    pub reasoning_bytes: u32,
    pub tool_call_deltas: u32,
    pub prompt_tokens: u32,
    pub completion_tokens: u32,
    pub total_tokens: u32,
    pub reasoning_tokens: u32,
    pub saw_done: bool,
    pub parse_errors: u32,
    pub finish_reason: String,
    pub model: String,
    pub error_message: String,
    pub content_text: String,
    pub reasoning_text: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ParsedCookieOutput {
    pub ok: bool,
    pub cookie: String,
    pub format: String,
    pub count: u32,
    pub key_cookies: Vec<String>,
    pub missing_important: Vec<String>,
    pub warnings: Vec<String>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct TokenEstimate {
    pub tokens: u32,
    pub chars: u32,
    pub cjk_chars: u32,
    pub ascii_words: u32,
    pub bytes: u32,
}

// ─── 1. Single-pass SSE stream telemetry & delta parser ───────────────────────

pub fn parse_sse_stream_bytes(buf: &[u8], collect_text: bool) -> SseStreamSummary {
    let mut out = SseStreamSummary::default();
    if collect_text {
        out.content_text.reserve(buf.len() / 4);
    }

    let mut pos = 0usize;
    let len = buf.len();
    while pos < len {
        let line_start = pos;
        while pos < len && buf[pos] != b'\n' {
            pos += 1;
        }
        let mut line_end = pos;
        if pos < len && buf[pos] == b'\n' {
            pos += 1;
        }
        if line_end > line_start && buf[line_end - 1] == b'\r' {
            line_end -= 1;
        }
        let line = trim_ascii(&buf[line_start..line_end]);
        if line.is_empty() || line[0] == b':' {
            continue;
        }
        if !line.starts_with(b"data:") {
            continue;
        }
        let payload = trim_ascii(&line[5..]);
        if payload.is_empty() {
            continue;
        }
        if payload == b"[DONE]" {
            out.saw_done = true;
            continue;
        }
        if payload[0] != b'{' || *payload.last().unwrap_or(&0) != b'}' {
            out.parse_errors += 1;
            continue;
        }

        out.event_count += 1;
        scan_sse_json_object(payload, collect_text, &mut out);
    }

    if out.total_tokens == 0 && (out.prompt_tokens > 0 || out.completion_tokens > 0) {
        out.total_tokens = out.prompt_tokens.saturating_add(out.completion_tokens);
    }
    out
}

fn scan_sse_json_object(data: &[u8], collect_text: bool, out: &mut SseStreamSummary) {
    let mut i = 0usize;
    let n = data.len();
    let mut in_error = false;
    let mut error_depth = 0usize;
    let mut depth = 0usize;

    while i < n {
        match data[i] {
            b'{' => {
                depth += 1;
                i += 1;
            }
            b'}' => {
                if in_error && depth == error_depth {
                    in_error = false;
                }
                depth = depth.saturating_sub(1);
                i += 1;
            }
            b'"' => {
                let (key_slice, next_i) = scan_json_raw_string(data, i);
                i = next_i;
                let mut j = skip_ws(data, i);
                if j >= n || data[j] != b':' {
                    continue;
                }
                j = skip_ws(data, j + 1);
                if j >= n {
                    break;
                }

                match key_slice {
                    b"content" => {
                        if data[j] == b'"' {
                            let (raw, end_i) = scan_json_raw_string(data, j);
                            if !raw.is_empty() {
                                if collect_text {
                                    let before = out.content_text.len();
                                    unescape_json_into(raw, &mut out.content_text);
                                    out.content_bytes = out
                                        .content_bytes
                                        .saturating_add((out.content_text.len() - before) as u32);
                                } else {
                                    out.content_bytes = out
                                        .content_bytes
                                        .saturating_add(decoded_json_str_len(raw) as u32);
                                }
                            }
                            i = end_i;
                        }
                    }
                    b"reasoning_content" => {
                        if data[j] == b'"' {
                            let (raw, end_i) = scan_json_raw_string(data, j);
                            if !raw.is_empty() {
                                if collect_text {
                                    let before = out.reasoning_text.len();
                                    unescape_json_into(raw, &mut out.reasoning_text);
                                    out.reasoning_bytes = out
                                        .reasoning_bytes
                                        .saturating_add((out.reasoning_text.len() - before) as u32);
                                } else {
                                    out.reasoning_bytes = out
                                        .reasoning_bytes
                                        .saturating_add(decoded_json_str_len(raw) as u32);
                                }
                            }
                            i = end_i;
                        }
                    }
                    b"tool_calls" => {
                        if data[j] == b'[' {
                            out.tool_call_deltas += 1;
                        }
                        i = j;
                    }
                    b"finish_reason" => {
                        if data[j] == b'"' {
                            let (raw, end_i) = scan_json_raw_string(data, j);
                            if !raw.is_empty() {
                                out.finish_reason.clear();
                                unescape_json_into(raw, &mut out.finish_reason);
                            }
                            i = end_i;
                        }
                    }
                    b"model" => {
                        if depth == 1 && data[j] == b'"' {
                            let (raw, end_i) = scan_json_raw_string(data, j);
                            if out.model.is_empty() && !raw.is_empty() {
                                unescape_json_into(raw, &mut out.model);
                            }
                            i = end_i;
                        }
                    }
                    b"prompt_tokens" | b"input_tokens" => {
                        if let Some((val, end_i)) = parse_u32_at(data, j) {
                            out.prompt_tokens = val;
                            i = end_i;
                        }
                    }
                    b"completion_tokens" | b"output_tokens" => {
                        if let Some((val, end_i)) = parse_u32_at(data, j) {
                            out.completion_tokens = val;
                            i = end_i;
                        }
                    }
                    b"total_tokens" => {
                        if let Some((val, end_i)) = parse_u32_at(data, j) {
                            out.total_tokens = val;
                            i = end_i;
                        }
                    }
                    b"reasoning_tokens" => {
                        if let Some((val, end_i)) = parse_u32_at(data, j) {
                            out.reasoning_tokens = val;
                            i = end_i;
                        }
                    }
                    b"error" => {
                        if data[j] == b'{' {
                            in_error = true;
                            error_depth = depth + 1;
                        } else if data[j] == b'"' {
                            let (raw, end_i) = scan_json_raw_string(data, j);
                            if !raw.is_empty() {
                                out.error_message.clear();
                                unescape_json_into(raw, &mut out.error_message);
                            }
                            i = end_i;
                        }
                    }
                    b"message" if in_error && data[j] == b'"' => {
                        let (raw, end_i) = scan_json_raw_string(data, j);
                        if !raw.is_empty() {
                            out.error_message.clear();
                            unescape_json_into(raw, &mut out.error_message);
                        }
                        i = end_i;
                    }
                    _ => {}
                }
            }
            _ => {
                i += 1;
            }
        }
    }
}

#[inline]
fn skip_ws(data: &[u8], mut i: usize) -> usize {
    while i < data.len() && matches!(data[i], b' ' | b'\t' | b'\r' | b'\n') {
        i += 1;
    }
    i
}

#[inline]
fn trim_ascii(s: &[u8]) -> &[u8] {
    let mut start = 0;
    let mut end = s.len();
    while start < end && s[start].is_ascii_whitespace() {
        start += 1;
    }
    while end > start && s[end - 1].is_ascii_whitespace() {
        end -= 1;
    }
    &s[start..end]
}

#[inline]
fn scan_json_raw_string(data: &[u8], quote_pos: usize) -> (&[u8], usize) {
    let start = quote_pos + 1;
    let mut i = start;
    let n = data.len();
    while i < n {
        let b = data[i];
        if b == b'\\' {
            i += 2;
            continue;
        }
        if b == b'"' {
            return (&data[start..i], i + 1);
        }
        i += 1;
    }
    (&data[start..n], n)
}

#[inline]
fn parse_u32_at(data: &[u8], start: usize) -> Option<(u32, usize)> {
    let mut i = start;
    let mut val: u32 = 0;
    let mut any = false;
    while i < data.len() && data[i].is_ascii_digit() {
        any = true;
        val = val.saturating_mul(10).saturating_add((data[i] - b'0') as u32);
        i += 1;
    }
    if any {
        Some((val, i))
    } else {
        None
    }
}

fn decoded_json_str_len(raw: &[u8]) -> usize {
    if !raw.contains(&b'\\') {
        return raw.len();
    }
    let mut count = 0usize;
    let mut i = 0usize;
    while i < raw.len() {
        if raw[i] == b'\\' && i + 1 < raw.len() {
            match raw[i + 1] {
                b'u' if i + 5 < raw.len() => {
                    if let Some(code) = parse_hex4(&raw[i + 2..i + 6]) {
                        if (0xD800..=0xDBFF).contains(&code)
                            && i + 11 < raw.len()
                            && raw[i + 6] == b'\\'
                            && raw[i + 7] == b'u'
                        {
                            if let Some(low) = parse_hex4(&raw[i + 8..i + 12]) {
                                if (0xDC00..=0xDFFF).contains(&low) {
                                    count += 4;
                                    i += 12;
                                    continue;
                                }
                            }
                        }
                        count += char::from_u32(code as u32)
                            .map(|c| c.len_utf8())
                            .unwrap_or(3);
                        i += 6;
                        continue;
                    }
                    count += 1;
                    i += 2;
                }
                _ => {
                    count += 1;
                    i += 2;
                }
            }
        } else {
            count += 1;
            i += 1;
        }
    }
    count
}

fn unescape_json_into(raw: &[u8], out: &mut String) {
    if !raw.contains(&b'\\') {
        out.push_str(&String::from_utf8_lossy(raw));
        return;
    }
    let mut i = 0usize;
    let n = raw.len();
    while i < n {
        if raw[i] != b'\\' {
            let start = i;
            while i < n && raw[i] != b'\\' {
                i += 1;
            }
            out.push_str(&String::from_utf8_lossy(&raw[start..i]));
            continue;
        }
        if i + 1 >= n {
            out.push('\\');
            break;
        }
        match raw[i + 1] {
            b'"' => {
                out.push('"');
                i += 2;
            }
            b'\\' => {
                out.push('\\');
                i += 2;
            }
            b'/' => {
                out.push('/');
                i += 2;
            }
            b'b' => {
                out.push('\u{0008}');
                i += 2;
            }
            b'f' => {
                out.push('\u{000C}');
                i += 2;
            }
            b'n' => {
                out.push('\n');
                i += 2;
            }
            b'r' => {
                out.push('\r');
                i += 2;
            }
            b't' => {
                out.push('\t');
                i += 2;
            }
            b'u' if i + 5 < n => {
                if let Some(code) = parse_hex4(&raw[i + 2..i + 6]) {
                    if (0xD800..=0xDBFF).contains(&code)
                        && i + 11 < n
                        && raw[i + 6] == b'\\'
                        && raw[i + 7] == b'u'
                    {
                        if let Some(low) = parse_hex4(&raw[i + 8..i + 12]) {
                            if (0xDC00..=0xDFFF).contains(&low) {
                                let cp = 0x10000
                                    + (((code as u32 - 0xD800) << 10) | (low as u32 - 0xDC00));
                                out.push(char::from_u32(cp).unwrap_or('\u{FFFD}'));
                                i += 12;
                                continue;
                            }
                        }
                    }
                    out.push(char::from_u32(code as u32).unwrap_or('\u{FFFD}'));
                    i += 6;
                } else {
                    out.push('u');
                    i += 2;
                }
            }
            other => {
                out.push(other as char);
                i += 2;
            }
        }
    }
}

#[inline]
fn parse_hex4(b: &[u8]) -> Option<u16> {
    if b.len() < 4 {
        return None;
    }
    let mut val = 0u16;
    for &c in &b[..4] {
        let d = match c {
            b'0'..=b'9' => (c - b'0') as u16,
            b'a'..=b'f' => (c - b'a' + 10) as u16,
            b'A'..=b'F' => (c - b'A' + 10) as u16,
            _ => return None,
        };
        val = (val << 4) | d;
    }
    Some(val)
}

// ─── 2. Multi-format Google cookie parser ────────────────────────────────────

struct OrderedCookies {
    order: Vec<String>,
    values: HashMap<String, (String, u8)>,
}

impl OrderedCookies {
    fn new() -> Self {
        Self {
            order: Vec::new(),
            values: HashMap::new(),
        }
    }

    fn insert_ranked(&mut self, name: String, value: String, rank: u8) {
        if name.is_empty() || value.is_empty() {
            return;
        }
        if let Some((prev_val, prev_rank)) = self.values.get_mut(&name) {
            if rank >= *prev_rank {
                *prev_val = value;
                *prev_rank = rank;
            }
        } else {
            self.order.push(name.clone());
            self.values.insert(name, (value, rank));
        }
    }

    fn insert(&mut self, name: String, value: String) {
        self.insert_ranked(name, value, 1);
    }

    fn is_empty(&self) -> bool {
        self.values.is_empty()
    }

    fn len(&self) -> usize {
        self.values.len()
    }

    fn contains(&self, k: &str) -> bool {
        self.values.contains_key(k)
    }

    fn to_header_string(&self) -> String {
        let mut out = String::with_capacity(self.order.len() * 48);
        for (idx, k) in self.order.iter().enumerate() {
            if idx > 0 {
                out.push_str("; ");
            }
            if let Some((v, _)) = self.values.get(k) {
                out.push_str(k);
                out.push('=');
                out.push_str(v);
            }
        }
        out
    }
}

#[inline]
fn is_cookie_attribute(name: &str) -> bool {
    name.eq_ignore_ascii_case("path")
        || name.eq_ignore_ascii_case("domain")
        || name.eq_ignore_ascii_case("expires")
        || name.eq_ignore_ascii_case("max-age")
        || name.eq_ignore_ascii_case("samesite")
        || name.eq_ignore_ascii_case("secure")
        || name.eq_ignore_ascii_case("httponly")
        || name.eq_ignore_ascii_case("priority")
}

#[inline]
fn gemini_domain_rank(domain: Option<&str>) -> u8 {
    let Some(raw) = domain else {
        return 1;
    };
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return 1;
    }
    let host = trimmed.trim_start_matches('.');
    if host.eq_ignore_ascii_case("gemini.google.com") {
        3
    } else if host.eq_ignore_ascii_case("google.com") {
        2
    } else {
        0
    }
}

fn parse_cookie_pairs(raw: &str) -> OrderedCookies {
    let mut map = OrderedCookies::new();
    for part in raw.split(';') {
        let trimmed = part.trim();
        if trimmed.is_empty() {
            continue;
        }
        let Some(eq) = trimmed.find('=') else {
            continue;
        };
        if eq == 0 {
            continue;
        }
        let name = trimmed[..eq].trim();
        let value = trimmed[eq + 1..].trim();
        if name.is_empty() || value.is_empty() || is_cookie_attribute(name) {
            continue;
        }
        map.insert(name.to_string(), value.to_string());
    }
    map
}

fn normalize_curl_continuations(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = String::with_capacity(input.len());
    let mut i = 0usize;
    while i < bytes.len() {
        if (bytes[i] == b'\\' || bytes[i] == b'^') && i + 1 < bytes.len() {
            let nl = if bytes[i + 1] == b'\n' {
                Some(i + 2)
            } else if bytes[i + 1] == b'\r' && i + 2 < bytes.len() && bytes[i + 2] == b'\n' {
                Some(i + 3)
            } else {
                None
            };
            if let Some(mut next) = nl {
                while next < bytes.len() && bytes[next].is_ascii_whitespace() {
                    next += 1;
                }
                out.push(' ');
                i = next;
                continue;
            }
        }
        let ch = input[i..].chars().next().unwrap();
        out.push(ch);
        i += ch.len_utf8();
    }
    out
}

fn looks_like_curl(input: &str) -> bool {
    let lower_prefix: String = input.chars().take(8).collect::<String>().to_ascii_lowercase();
    if lower_prefix.starts_with("curl ") || lower_prefix.starts_with("curl\t") {
        return true;
    }
    let bytes = input.as_bytes();
    for flag in ["-H", "--header", "-b", "--cookie"] {
        let mut start = 0usize;
        while let Some(pos) = input[start..].find(flag) {
            let abs = start + pos;
            let before_ok = abs == 0 || bytes[abs - 1].is_ascii_whitespace();
            let after = abs + flag.len();
            if before_ok && after < bytes.len() && bytes[after].is_ascii_whitespace() {
                let mut k = after;
                while k < bytes.len() && bytes[k].is_ascii_whitespace() {
                    k += 1;
                }
                if k < bytes.len()
                    && (bytes[k] == b'\''
                        || bytes[k] == b'"'
                        || (bytes[k] == b'$' && k + 1 < bytes.len() && bytes[k + 1] == b'\''))
                {
                    return true;
                }
            }
            start = abs + 1;
        }
    }
    false
}

fn extract_from_curl(input: &str) -> Option<OrderedCookies> {
    let norm = normalize_curl_continuations(input);
    let bytes = norm.as_bytes();
    let n = bytes.len();
    let mut i = 0usize;

    while i < n {
        if i > 0 && !bytes[i - 1].is_ascii_whitespace() {
            i += 1;
            continue;
        }
        let is_header = starts_with_flag(&norm[i..], "-H") || starts_with_flag(&norm[i..], "--header");
        let is_cookie = starts_with_flag(&norm[i..], "-b") || starts_with_flag(&norm[i..], "--cookie");
        if !is_header && !is_cookie {
            i += 1;
            continue;
        }
        let flag_len = if norm[i..].starts_with("--header") || norm[i..].starts_with("--cookie") {
            8
        } else {
            2
        };
        let mut j = i + flag_len;
        while j < n && bytes[j].is_ascii_whitespace() {
            j += 1;
        }
        if j >= n {
            break;
        }
        let (quote, val_start) = if bytes[j] == b'$' && j + 1 < n && bytes[j + 1] == b'\'' {
            (b'\'', j + 2)
        } else if bytes[j] == b'\'' || bytes[j] == b'"' {
            (bytes[j], j + 1)
        } else {
            i = j;
            continue;
        };
        let mut k = val_start;
        while k < n && bytes[k] != quote {
            if bytes[k] == b'\\' && k + 1 < n {
                k += 2;
            } else {
                k += 1;
            }
        }
        if k > val_start {
            let raw_val = &norm[val_start..k];
            let unescaped = raw_val.replace("\\'", "'").replace("\\\"", "\"");
            if is_cookie {
                let pairs = parse_cookie_pairs(&unescaped);
                if !pairs.is_empty() {
                    return Some(pairs);
                }
            } else {
                let trimmed = unescaped.trim_start();
                if trimmed.len() >= 7 && trimmed[..7].eq_ignore_ascii_case("cookie:") {
                    let pairs = parse_cookie_pairs(trimmed[7..].trim_start());
                    if !pairs.is_empty() {
                        return Some(pairs);
                    }
                }
            }
        }
        i = (k + 1).min(n);
    }
    None
}

#[inline]
fn starts_with_flag(s: &str, flag: &str) -> bool {
    if !s.starts_with(flag) {
        return false;
    }
    s.as_bytes()
        .get(flag.len())
        .is_some_and(|b| b.is_ascii_whitespace())
}

#[inline]
fn gemini_domain_rank_bytes(domain: Option<&[u8]>) -> u8 {
    let Some(raw) = domain else {
        return 1;
    };
    let trimmed = trim_ascii(raw);
    if trimmed.is_empty() {
        return 1;
    }
    let mut start = 0usize;
    while start < trimmed.len() && trimmed[start] == b'.' {
        start += 1;
    }
    let host = &trimmed[start..];
    if host.eq_ignore_ascii_case(b"gemini.google.com") {
        3
    } else if host.eq_ignore_ascii_case(b"google.com") {
        2
    } else {
        0
    }
}

/// Single-pass JSON cookie array scanner: extracts complete top-level `{...}` cookie
/// entries with zero allocation for non-Google domains, AND reports whether the outer
/// array was cleanly terminated (no separate pass needed).
fn extract_json_cookie_objects_single_pass(data: &[u8]) -> (OrderedCookies, bool) {
    let mut map = OrderedCookies::new();
    let n = data.len();
    let mut i = 0usize;
    let mut arr_depth = 0i32;
    let mut complete = false;

    while i < n {
        match data[i] {
            b'[' => {
                arr_depth += 1;
                i += 1;
            }
            b']' => {
                arr_depth -= 1;
                i += 1;
                if arr_depth == 0 {
                    complete = trim_ascii(&data[i..]).is_empty();
                    break;
                }
                if arr_depth < 0 {
                    return (map, false);
                }
            }
            b'{' => {
                let Some(next_i) = parse_cookie_json_object_inline(data, i, &mut map) else {
                    // Unterminated object (truncated JSON)
                    return (map, false);
                };
                i = next_i;
            }
            b'"' => {
                let (_, next_i) = scan_json_raw_string(data, i);
                i = next_i;
            }
            _ => {
                i += 1;
            }
        }
    }
    (map, complete && arr_depth == 0)
}

fn extract_json_cookie_objects(data: &[u8]) -> OrderedCookies {
    extract_json_cookie_objects_single_pass(data).0
}

#[inline]
fn decode_trimmed_json_bytes(raw: &[u8]) -> String {
    if !raw.contains(&b'\\') {
        return String::from_utf8_lossy(trim_ascii(raw)).into_owned();
    }
    let mut s = String::with_capacity(raw.len());
    unescape_json_into(raw, &mut s);
    let trimmed = s.trim();
    if trimmed.len() == s.len() {
        s
    } else {
        trimmed.to_string()
    }
}

fn parse_cookie_json_object_inline(
    data: &[u8],
    start: usize,
    map: &mut OrderedCookies,
) -> Option<usize> {
    let mut name_raw: Option<&[u8]> = None;
    let mut value_raw: Option<&[u8]> = None;
    let mut domain_raw: Option<&[u8]> = None;

    let n = data.len();
    let mut i = start + 1;
    let mut depth = 1usize;

    while i < n {
        match data[i] {
            b'{' | b'[' => {
                depth += 1;
                i += 1;
            }
            b'}' => {
                depth -= 1;
                i += 1;
                if depth == 0 {
                    if let (Some(nr), Some(vr)) = (name_raw, value_raw) {
                        let rank = if let Some(dr) = domain_raw {
                            if dr.contains(&b'\\') {
                                let d = decode_trimmed_json_bytes(dr);
                                gemini_domain_rank(Some(&d))
                            } else {
                                gemini_domain_rank_bytes(Some(dr))
                            }
                        } else {
                            1
                        };
                        if rank > 0 {
                            let name = decode_trimmed_json_bytes(nr);
                            let value = decode_trimmed_json_bytes(vr);
                            if !name.is_empty() && !value.is_empty() {
                                map.insert_ranked(name, value, rank);
                            }
                        }
                    }
                    return Some(i);
                }
            }
            b']' => {
                depth = depth.saturating_sub(1);
                i += 1;
            }
            b'"' => {
                let (key_raw, next_i) = scan_json_raw_string(data, i);
                i = next_i;
                if depth != 1 {
                    continue;
                }
                let mut j = skip_ws(data, i);
                if j >= n || data[j] != b':' {
                    continue;
                }
                j = skip_ws(data, j + 1);
                if j >= n {
                    return None;
                }
                if data[j] == b'"' {
                    let (val_raw, end_i) = scan_json_raw_string(data, j);
                    if end_i > n || data.get(end_i.saturating_sub(1)) != Some(&b'"') {
                        return None;
                    }
                    i = end_i;
                    match key_raw {
                        b"name" => name_raw = Some(val_raw),
                        b"value" => value_raw = Some(val_raw),
                        b"domain" => domain_raw = Some(val_raw),
                        _ => {}
                    }
                } else {
                    i = j;
                }
            }
            _ => i += 1,
        }
    }
    None
}

fn extract_from_json_object(data: &[u8]) -> Option<OrderedCookies> {
    // Handles:
    // 1. Playwright storageState {"cookies":[...]}
    // 2. {"cookie":"k=v; ..."}
    // 3. Flat {"__Secure-1PSID":"...", "OSID":"..."}
    let mut i = 1usize;
    let n = data.len();
    let mut depth = 1usize;
    let mut flat = OrderedCookies::new();

    while i < n {
        match data[i] {
            b'{' | b'[' => {
                depth += 1;
                i += 1;
            }
            b'}' | b']' => {
                depth = depth.saturating_sub(1);
                i += 1;
            }
            b'"' => {
                let (key_raw, next_i) = scan_json_raw_string(data, i);
                i = next_i;
                if depth != 1 {
                    continue;
                }
                let mut j = skip_ws(data, i);
                if j >= n || data[j] != b':' {
                    continue;
                }
                j = skip_ws(data, j + 1);
                if j >= n {
                    break;
                }
                if key_raw == b"cookies" && data[j] == b'[' {
                    // Find matching ']'
                    let arr_start = j;
                    let mut arr_depth = 0usize;
                    let mut in_str = false;
                    let mut esc = false;
                    let mut arr_end = n;
                    for (idx, &b) in data[arr_start..].iter().enumerate() {
                        if in_str {
                            if esc {
                                esc = false;
                            } else if b == b'\\' {
                                esc = true;
                            } else if b == b'"' {
                                in_str = false;
                            }
                            continue;
                        }
                        match b {
                            b'"' => in_str = true,
                            b'[' => arr_depth += 1,
                            b']' => {
                                arr_depth = arr_depth.saturating_sub(1);
                                if arr_depth == 0 {
                                    arr_end = arr_start + idx + 1;
                                    break;
                                }
                            }
                            _ => {}
                        }
                    }
                    let extracted = extract_json_cookie_objects(&data[arr_start..arr_end]);
                    if !extracted.is_empty() {
                        return Some(extracted);
                    }
                    i = arr_end;
                    continue;
                }
                if data[j] == b'"' {
                    let (val_raw, end_i) = scan_json_raw_string(data, j);
                    i = end_i;
                    let mut k_str = String::new();
                    let mut v_str = String::new();
                    unescape_json_into(key_raw, &mut k_str);
                    unescape_json_into(val_raw, &mut v_str);
                    let k_trim = k_str.trim();
                    let v_trim = v_str.trim();
                    if k_trim == "cookie" && v_trim.contains('=') {
                        let pairs = parse_cookie_pairs(v_trim);
                        if !pairs.is_empty() {
                            return Some(pairs);
                        }
                    }
                    if !k_trim.is_empty() && !v_trim.is_empty() {
                        flat.insert(k_trim.to_string(), v_trim.to_string());
                    }
                }
            }
            _ => i += 1,
        }
    }

    if flat.is_empty() {
        None
    } else {
        Some(flat)
    }
}



fn extract_from_netscape(input: &str) -> Option<OrderedCookies> {
    let mut map = OrderedCookies::new();
    let mut matched_lines = 0usize;
    for line in input.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let normalized = if trimmed.len() >= 10 && trimmed[..10].eq_ignore_ascii_case("#httponly_") {
            &trimmed[10..]
        } else {
            trimmed
        };
        if normalized.is_empty() || normalized.starts_with('#') {
            continue;
        }
        let cols: Vec<&str> = normalized.split('\t').collect();
        if cols.len() >= 7 {
            let rank = gemini_domain_rank(Some(cols[0]));
            if rank == 0 {
                continue;
            }
            let name = cols[5].trim();
            let value = cols[6..].join("\t");
            let value_trim = value.trim();
            if !name.is_empty() && !value_trim.is_empty() {
                map.insert_ranked(name.to_string(), value_trim.to_string(), rank);
                matched_lines += 1;
            }
        }
    }
    if matched_lines > 0 {
        Some(map)
    } else {
        None
    }
}

pub fn parse_google_cookie_input(raw: &str) -> ParsedCookieOutput {
    let input = raw.trim();
    if input.is_empty() {
        return ParsedCookieOutput {
            ok: false,
            cookie: String::new(),
            format: "empty".to_string(),
            count: 0,
            key_cookies: Vec::new(),
            missing_important: IMPORTANT_COOKIE_KEYS.iter().map(|s| (*s).to_string()).collect(),
            warnings: Vec::new(),
            error: Some(
                "Paste your gemini.google.com cookie header, Copy-as-cURL, or JSON cookie export."
                    .to_string(),
            ),
        };
    }

    let mut pairs: Option<OrderedCookies> = None;
    let mut format = "header";
    let mut looked_like_truncated_json = false;

    let first_byte = input.as_bytes()[0];
    if first_byte != b'[' && first_byte != b'{' && looks_like_curl(input) {
        if let Some(p) = extract_from_curl(input) {
            if !p.is_empty() {
                pairs = Some(p);
                format = "curl";
            }
        }
    }

    if pairs.is_none() {
        let bytes = input.as_bytes();
        if first_byte == b'[' {
            let (extracted, complete) = extract_json_cookie_objects_single_pass(bytes);
            if complete {
                if !extracted.is_empty() {
                    pairs = Some(extracted);
                    format = "json";
                }
            } else {
                looked_like_truncated_json = true;
                if !extracted.is_empty() {
                    pairs = Some(extracted);
                    format = "json-partial";
                }
            }
        } else if first_byte == b'{' && bytes.last() == Some(&b'}') {
            if let Some(extracted) = extract_from_json_object(bytes) {
                if !extracted.is_empty() {
                    pairs = Some(extracted);
                    format = "json";
                }
            }
        }
    }

    if pairs.is_none() {
        if let Some(p) = extract_from_netscape(input) {
            if !p.is_empty() {
                pairs = Some(p);
                format = "netscape";
            }
        }
    }

    if pairs.is_none() && !looked_like_truncated_json {
        let mut stripped = input;
        if stripped.len() >= 7 && stripped[..7].eq_ignore_ascii_case("cookie:") {
            stripped = stripped[7..].trim_start();
        }
        if stripped.len() >= 2
            && ((stripped.starts_with('\'') && stripped.ends_with('\''))
                || (stripped.starts_with('"') && stripped.ends_with('"')))
        {
            stripped = &stripped[1..stripped.len() - 1];
        }
        let p = parse_cookie_pairs(stripped.trim());
        if !p.is_empty() {
            pairs = Some(p);
            format = "header";
        }
    }

    let Some(pairs) = pairs else {
        return ParsedCookieOutput {
            ok: false,
            cookie: String::new(),
            format: if looked_like_truncated_json {
                "json-partial".to_string()
            } else {
                format.to_string()
            },
            count: 0,
            key_cookies: Vec::new(),
            missing_important: IMPORTANT_COOKIE_KEYS.iter().map(|s| (*s).to_string()).collect(),
            warnings: Vec::new(),
            error: Some(if looked_like_truncated_json {
                "Cookie JSON looks truncated (mobile text boxes cap at 2,000 chars). Copy the JSON and tap + -> Cookie in chat (16 KB), use Cookie File, or Export -> Header String.".to_string()
            } else {
                "No valid cookies found. Copy the Cookie header, Export -> JSON, or \"Copy as cURL\" from a signed-in gemini.google.com tab.".to_string()
            }),
        };
    };

    let key_cookies: Vec<String> = IMPORTANT_COOKIE_KEYS
        .iter()
        .filter(|k| pairs.contains(k))
        .map(|s| (*s).to_string())
        .collect();
    let missing_important: Vec<String> = IMPORTANT_COOKIE_KEYS
        .iter()
        .filter(|k| !pairs.contains(k))
        .map(|s| (*s).to_string())
        .collect();
    let has_psid = pairs.contains("__Secure-1PSID") || pairs.contains("__Secure-3PSID");

    if !has_psid {
        return ParsedCookieOutput {
            ok: false,
            cookie: String::new(),
            format: format.to_string(),
            count: pairs.len() as u32,
            key_cookies,
            missing_important,
            warnings: Vec::new(),
            error: Some(if looked_like_truncated_json {
                "Cookie JSON was truncated before __Secure-1PSID (mobile text boxes cap at 2,000 chars). Copy the full JSON and tap + -> Cookie in chat (16 KB), use Cookie File, or Export -> Header String.".to_string()
            } else {
                "Missing __Secure-1PSID cookie. Make sure you are signed into gemini.google.com and copied the full Cookie header or Cookie-Editor JSON (including HttpOnly cookies).".to_string()
            }),
        };
    }

    let mut warnings = Vec::new();
    if !pairs.contains("__Secure-1PSIDTS") {
        warnings.push(
            "Missing __Secure-1PSIDTS — session may expire sooner; copy the full Cookie header from DevTools Network tab."
                .to_string(),
        );
    }
    if !pairs.contains("OSID") {
        warnings.push(
            "Missing OSID — paid/Ultra models may downgrade to Hydrogen unless OSID from gemini.google.com is included."
                .to_string(),
        );
    }

    ParsedCookieOutput {
        ok: true,
        cookie: pairs.to_header_string(),
        format: format.to_string(),
        count: pairs.len() as u32,
        key_cookies,
        missing_important,
        warnings,
        error: None,
    }
}

// ─── 3. Single-pass sensitive cookie / token log redactor ────────────────────

#[inline]
fn is_ident_byte(b: u8) -> bool {
    b.is_ascii_alphanumeric() || b == b'_' || b == b'-'
}

#[inline]
fn is_value_stop(b: u8) -> bool {
    matches!(
        b,
        b';' | b' ' | b'\t' | b'\r' | b'\n' | b'"' | b'\'' | b',' | b')' | b']' | b'}'
    )
}

pub fn redact_sensitive_log(input: &str) -> String {
    let bytes = input.as_bytes();
    let n = bytes.len();
    let mut out = String::new();
    let mut i = 0usize;
    let mut copy_from = 0usize;

    while i < n {
        let b = bytes[i];
        // Fast 1-byte pre-filter: only bytes that can start a sensitive key/token
        if !matches!(b, b'_' | b'S' | b's' | b'B' | b'b' | b'A' | b'H' | b'O') {
            i += 1;
            continue;
        }
        if i > 0 && is_ident_byte(bytes[i - 1]) {
            i += 1;
            continue;
        }

        match b {
            b'b' | b'B' => {
                if i + 7 < n
                    && bytes[i + 6] == b' '
                    && bytes[i..i + 6].eq_ignore_ascii_case(b"bearer")
                {
                    let mut val_start = i + 7;
                    while val_start < n && bytes[val_start] == b' ' {
                        val_start += 1;
                    }
                    let mut end = val_start;
                    while end < n && !is_value_stop(bytes[end]) {
                        end += 1;
                    }
                    if end > val_start {
                        if out.is_empty() {
                            out.reserve(n);
                        }
                        out.push_str(&input[copy_from..val_start]);
                        out.push_str("[REDACTED]");
                        i = end;
                        copy_from = i;
                        continue;
                    }
                }
            }
            b's' => {
                if i + 11 <= n && bytes[i + 1] == b'k' && bytes[i + 2] == b'-' {
                    let mut end = i + 3;
                    while end < n && is_ident_byte(bytes[end]) {
                        end += 1;
                    }
                    if end - (i + 3) >= 8 {
                        if out.is_empty() {
                            out.reserve(n);
                        }
                        out.push_str(&input[copy_from..i]);
                        out.push_str("sk-[REDACTED]");
                        i = end;
                        copy_from = i;
                        continue;
                    }
                } else if i + 12 < n
                    && bytes[i + 11] == b' '
                    && bytes[i..i + 11].eq_ignore_ascii_case(b"sapisidhash")
                {
                    let val_start = i + 12;
                    let mut end = val_start;
                    while end < n && !is_value_stop(bytes[end]) {
                        end += 1;
                    }
                    if end > val_start {
                        if out.is_empty() {
                            out.reserve(n);
                        }
                        out.push_str(&input[copy_from..val_start]);
                        out.push_str("[REDACTED]");
                        i = end;
                        copy_from = i;
                        continue;
                    }
                }
            }
            b'S' => {
                if i + 12 < n
                    && bytes[i + 11] == b' '
                    && bytes[i..i + 11].eq_ignore_ascii_case(b"sapisidhash")
                {
                    let val_start = i + 12;
                    let mut end = val_start;
                    while end < n && !is_value_stop(bytes[end]) {
                        end += 1;
                    }
                    if end > val_start {
                        if out.is_empty() {
                            out.reserve(n);
                        }
                        out.push_str(&input[copy_from..val_start]);
                        out.push_str("[REDACTED]");
                        i = end;
                        copy_from = i;
                        continue;
                    }
                }
                const S_KEYS: &[&[u8]] = &[b"SAPISID", b"SIDCC", b"SSID", b"SID"];
                let mut matched = false;
                for &kb in S_KEYS {
                    let kl = kb.len();
                    if i + kl < n && bytes[i + kl] == b'=' && &bytes[i..i + kl] == kb {
                        let val_start = i + kl + 1;
                        let mut end = val_start;
                        while end < n && !is_value_stop(bytes[end]) {
                            end += 1;
                        }
                        if end > val_start {
                            if out.is_empty() {
                                out.reserve(n);
                            }
                            out.push_str(&input[copy_from..val_start]);
                            out.push_str("[REDACTED]");
                            i = end;
                            copy_from = i;
                            matched = true;
                            break;
                        }
                    }
                }
                if matched {
                    continue;
                }
            }
            b'_' => {
                if i + 14 < n && &bytes[i..i + 9] == b"__Secure-" {
                    let mut matched = false;
                    for &kb in &[
                        &b"__Secure-1PSIDTS"[..],
                        &b"__Secure-1PAPISID"[..],
                        &b"__Secure-1PSIDCC"[..],
                        &b"__Secure-1PSID"[..],
                        &b"__Secure-3PSIDTS"[..],
                        &b"__Secure-3PAPISID"[..],
                        &b"__Secure-3PSIDCC"[..],
                        &b"__Secure-3PSID"[..],
                    ] {
                        let kl = kb.len();
                        if i + kl < n && bytes[i + kl] == b'=' && &bytes[i..i + kl] == kb {
                            let val_start = i + kl + 1;
                            let mut end = val_start;
                            while end < n && !is_value_stop(bytes[end]) {
                                end += 1;
                            }
                            if end > val_start {
                                if out.is_empty() {
                                    out.reserve(n);
                                }
                                out.push_str(&input[copy_from..val_start]);
                                out.push_str("[REDACTED]");
                                i = end;
                                copy_from = i;
                                matched = true;
                                break;
                            }
                        }
                    }
                    if matched {
                        continue;
                    }
                }
            }
            b'A' | b'H' | b'O' => {
                let kb: &[u8] = match b {
                    b'A' => b"APISID",
                    b'H' => b"HSID",
                    _ => b"OSID",
                };
                let kl = kb.len();
                if i + kl < n && bytes[i + kl] == b'=' && &bytes[i..i + kl] == kb {
                    let val_start = i + kl + 1;
                    let mut end = val_start;
                    while end < n && !is_value_stop(bytes[end]) {
                        end += 1;
                    }
                    if end > val_start {
                        if out.is_empty() {
                            out.reserve(n);
                        }
                        out.push_str(&input[copy_from..val_start]);
                        out.push_str("[REDACTED]");
                        i = end;
                        copy_from = i;
                        continue;
                    }
                }
            }
            _ => {}
        }
        i += 1;
    }

    if copy_from == 0 {
        return input.to_string();
    }
    out.push_str(&input[copy_from..]);
    out
}

// ─── 4. Fast UTF-8 CJK + Latin BPE-aware token estimator ─────────────────────

#[inline]
fn is_cjk_char(c: char) -> bool {
    let cp = c as u32;
    (0x4E00..=0x9FFF).contains(&cp)
        || (0x3400..=0x4DBF).contains(&cp)
        || (0x3040..=0x30FF).contains(&cp)
        || (0xAC00..=0xD7AF).contains(&cp)
        || (0xF900..=0xFAFF).contains(&cp)
        || (0xFF00..=0xFFEF).contains(&cp)
}

pub fn estimate_tokens(text: &str) -> TokenEstimate {
    let bytes = text.len() as u32;
    if text.is_empty() {
        return TokenEstimate::default();
    }

    let mut chars = 0u32;
    let mut cjk_chars = 0u32;
    let mut ascii_words = 0u32;
    let mut tokens_x10 = 0u64;

    let mut run_kind = 0u8; // 0=none, 1=ascii_alpha, 2=ascii_digit
    let mut run_len = 0u32;

    let flush_run = |kind: u8, len: u32, tok_x10: &mut u64, words: &mut u32| {
        if len == 0 {
            return;
        }
        if kind == 1 {
            *words += 1;
            // ~4 ASCII letters per BPE token (minimum 1 token per word)
            let t = len.div_ceil(4).max(1) as u64;
            *tok_x10 += t * 10;
        } else if kind == 2 {
            // Digits pack ~3 digits per BPE token
            let t = len.div_ceil(3).max(1) as u64;
            *tok_x10 += t * 10;
        }
    };

    for ch in text.chars() {
        chars += 1;
        if ch.is_ascii() {
            let b = ch as u8;
            if b.is_ascii_alphabetic() || b == b'_' {
                if run_kind == 1 {
                    run_len += 1;
                } else {
                    flush_run(run_kind, run_len, &mut tokens_x10, &mut ascii_words);
                    run_kind = 1;
                    run_len = 1;
                }
            } else if b.is_ascii_digit() {
                if run_kind == 2 {
                    run_len += 1;
                } else {
                    flush_run(run_kind, run_len, &mut tokens_x10, &mut ascii_words);
                    run_kind = 2;
                    run_len = 1;
                }
            } else {
                flush_run(run_kind, run_len, &mut tokens_x10, &mut ascii_words);
                run_kind = 0;
                run_len = 0;
                if b == b'\n' {
                    tokens_x10 += 10;
                } else if !b.is_ascii_whitespace() {
                    // Code / punctuation symbol ~ 0.8 token on average
                    tokens_x10 += 8;
                }
            }
        } else {
            flush_run(run_kind, run_len, &mut tokens_x10, &mut ascii_words);
            run_kind = 0;
            run_len = 0;
            if is_cjk_char(ch) {
                cjk_chars += 1;
                // CJK characters average ~1.1 tokens in cl100k_base / ~0.7 in SentencePiece;
                // 0.85 balances Chinese/Japanese/Korean BPE + Gemini estimates accurately.
                tokens_x10 += 9;
            } else if !ch.is_whitespace() {
                tokens_x10 += 12;
            }
        }
    }
    flush_run(run_kind, run_len, &mut tokens_x10, &mut ascii_words);

    let tokens = (tokens_x10.div_ceil(10) as u32).max(1);
    TokenEstimate {
        tokens,
        chars,
        cjk_chars,
        ascii_words,
        bytes,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_sse_stream_summary() {
        let sse = concat!(
            ": ping\n\n",
            "data: {\"id\":\"chatcmpl-1\",\"model\":\"gemini-4-carbon\",\"choices\":[{\"index\":0,\"delta\":{\"role\":\"assistant\",\"reasoning_content\":\"Step 1\\n\"}}]}\n\n",
            "data: {\"id\":\"chatcmpl-1\",\"choices\":[{\"index\":0,\"delta\":{\"content\":\"Hello \"}}]}\n\n",
            "data: {\"id\":\"chatcmpl-1\",\"choices\":[{\"index\":0,\"delta\":{\"content\":\"世界!\"}}]}\n\n",
            "data: {\"id\":\"chatcmpl-1\",\"choices\":[{\"index\":0,\"delta\":{\"tool_calls\":[{\"index\":0,\"id\":\"call_1\"}]}}]}\n\n",
            "data: {\"id\":\"chatcmpl-1\",\"choices\":[{\"index\":0,\"delta\":{},\"finish_reason\":\"tool_calls\"}],\"usage\":{\"prompt_tokens\":120,\"completion_tokens\":45,\"total_tokens\":165,\"reasoning_tokens\":12}}\n\n",
            "data: [DONE]\n\n"
        );
        let s = parse_sse_stream_bytes(sse.as_bytes(), true);
        assert_eq!(s.event_count, 5);
        assert!(s.saw_done);
        assert_eq!(s.parse_errors, 0);
        assert_eq!(s.model, "gemini-4-carbon");
        assert_eq!(s.reasoning_text, "Step 1\n");
        assert_eq!(s.content_text, "Hello 世界!");
        assert_eq!(s.content_bytes, "Hello 世界!".len() as u32);
        assert_eq!(s.tool_call_deltas, 1);
        assert_eq!(s.finish_reason, "tool_calls");
        assert_eq!(s.prompt_tokens, 120);
        assert_eq!(s.completion_tokens, 45);
        assert_eq!(s.total_tokens, 165);
        assert_eq!(s.reasoning_tokens, 12);
    }

    #[test]
    fn test_sse_error_frame() {
        let sse = "data: {\"choices\":[],\"error\":{\"message\":\"upstream 502\",\"type\":\"upstream_error\"}}\n\ndata: [DONE]\n\n";
        let s = parse_sse_stream_bytes(sse.as_bytes(), false);
        assert_eq!(s.error_message, "upstream 502");
        assert!(s.saw_done);
    }

    #[test]
    fn test_cookie_header_curl_json_netscape() {
        let r1 = parse_google_cookie_input(
            "Cookie: SID=abc; __Secure-1PSID=psid123; __Secure-1PSIDTS=ts456; OSID=osid789; SAPISID=sapi000",
        );
        assert!(r1.ok);
        assert_eq!(r1.format, "header");
        assert_eq!(r1.count, 5);
        assert!(r1.warnings.is_empty());

        let curl = "curl 'https://gemini.google.com/app' \\\n  -H 'cookie: __Secure-1PSID=foo; __Secure-1PSIDTS=bar; OSID=baz' \\\n  -H 'user-agent: Mozilla/5.0'";
        let r2 = parse_google_cookie_input(curl);
        assert!(r2.ok);
        assert_eq!(r2.format, "curl");
        assert_eq!(r2.count, 3);

        let partial = "[{\"domain\":\".google.com\",\"name\":\"__Secure-1PSID\",\"value\":\"p_trunc\"},{\"domain\":\"gemini.google.com\",\"name\":\"OSID\",\"value\":\"os_trunc\"},{\"domain\":\".google.com\",\"name\":\"NID\",\"value\":\"cut";
        let r3 = parse_google_cookie_input(partial);
        assert!(r3.ok);
        assert_eq!(r3.format, "json-partial");
        assert!(r3.cookie.contains("__Secure-1PSID=p_trunc"));
        assert!(r3.cookie.contains("OSID=os_trunc"));

        let netscape = "# Netscape\n#HttpOnly_.google.com\tTRUE\t/\tTRUE\t1999999999\t__Secure-1PSID\tnet1\n#HttpOnly_gemini.google.com\tFALSE\t/\tTRUE\t1999999999\tOSID\tgem_osid\n#HttpOnly_mail.google.com\tFALSE\t/\tTRUE\t1999999999\tOSID\tmail_osid\n";
        let r4 = parse_google_cookie_input(netscape);
        assert!(r4.ok);
        assert_eq!(r4.format, "netscape");
        assert!(r4.cookie.contains("OSID=gem_osid"));
        assert!(!r4.cookie.contains("mail_osid"));
    }

    #[test]
    fn test_redact_sensitive_log() {
        let raw = "[cookie] failed Header: __Secure-1PSID=secret123; SAPISID=sapi_val; OSID=osid_v Authorization: Bearer tok_xyz999 SAPISIDHASH 1700_abcdef01 key=sk-secretkey123456";
        let red = redact_sensitive_log(raw);
        assert!(!red.contains("secret123"));
        assert!(!red.contains("sapi_val"));
        assert!(!red.contains("osid_v"));
        assert!(!red.contains("tok_xyz999"));
        assert!(!red.contains("1700_abcdef01"));
        assert!(!red.contains("secretkey123456"));
        assert!(red.contains("__Secure-1PSID=[REDACTED]"));
        assert!(red.contains("SAPISID=[REDACTED]"));
        assert!(red.contains("Bearer [REDACTED]"));
        assert!(red.contains("SAPISIDHASH [REDACTED]"));
        assert!(red.contains("sk-[REDACTED]"));

        // Must NOT touch normal log messages mentioning cookie names without '='
        let normal = "[rotate] 账号 #6 刷新了 SIDCC 和 1PSIDTS 成功";
        assert_eq!(redact_sensitive_log(normal), normal);
    }

    #[test]
    fn test_estimate_tokens() {
        let e = estimate_tokens("Hello world! 你好世界 2026");
        assert!(e.tokens >= 6 && e.tokens <= 12);
        assert_eq!(e.cjk_chars, 4);
        assert_eq!(e.ascii_words, 2);
        assert_eq!(estimate_tokens("").tokens, 0);
    }
}
