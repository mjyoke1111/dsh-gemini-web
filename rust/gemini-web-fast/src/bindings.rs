use napi::bindgen_prelude::Buffer;
use napi_derive::napi;

use crate::engine::{
    estimate_tokens, parse_google_cookie_input, parse_sse_stream_bytes, redact_sensitive_log,
};

#[napi(object)]
pub struct JsSseStreamSummary {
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

#[napi(object)]
pub struct JsParsedCookie {
    pub ok: bool,
    pub cookie: String,
    pub format: String,
    pub count: u32,
    pub key_cookies: Vec<String>,
    pub missing_important: Vec<String>,
    pub warnings: Vec<String>,
    pub error: Option<String>,
}

#[napi(object)]
pub struct JsTokenEstimate {
    pub tokens: u32,
    pub chars: u32,
    pub cjk_chars: u32,
    pub ascii_words: u32,
    pub bytes: u32,
}

#[napi]
pub fn parse_sse_stream_fast(buf: Buffer, collect_text: Option<bool>) -> JsSseStreamSummary {
    let s = parse_sse_stream_bytes(buf.as_ref(), collect_text.unwrap_or(false));
    JsSseStreamSummary {
        event_count: s.event_count,
        content_bytes: s.content_bytes,
        reasoning_bytes: s.reasoning_bytes,
        tool_call_deltas: s.tool_call_deltas,
        prompt_tokens: s.prompt_tokens,
        completion_tokens: s.completion_tokens,
        total_tokens: s.total_tokens,
        reasoning_tokens: s.reasoning_tokens,
        saw_done: s.saw_done,
        parse_errors: s.parse_errors,
        finish_reason: s.finish_reason,
        model: s.model,
        error_message: s.error_message,
        content_text: s.content_text,
        reasoning_text: s.reasoning_text,
    }
}

#[napi]
pub fn parse_google_cookie_fast(raw: String) -> JsParsedCookie {
    let p = parse_google_cookie_input(&raw);
    JsParsedCookie {
        ok: p.ok,
        cookie: p.cookie,
        format: p.format,
        count: p.count,
        key_cookies: p.key_cookies,
        missing_important: p.missing_important,
        warnings: p.warnings,
        error: p.error,
    }
}

#[napi]
pub fn parse_google_cookie_buffer_fast(buf: Buffer) -> JsParsedCookie {
    let raw = String::from_utf8_lossy(buf.as_ref());
    let p = parse_google_cookie_input(&raw);
    JsParsedCookie {
        ok: p.ok,
        cookie: p.cookie,
        format: p.format,
        count: p.count,
        key_cookies: p.key_cookies,
        missing_important: p.missing_important,
        warnings: p.warnings,
        error: p.error,
    }
}

#[napi]
pub fn redact_sensitive_log_fast(input: String) -> String {
    redact_sensitive_log(&input)
}

#[napi]
pub fn redact_sensitive_log_buffer_fast(buf: Buffer) -> String {
    let input = String::from_utf8_lossy(buf.as_ref());
    redact_sensitive_log(&input)
}

#[napi]
pub fn estimate_tokens_fast(input: String) -> JsTokenEstimate {
    let e = estimate_tokens(&input);
    JsTokenEstimate {
        tokens: e.tokens,
        chars: e.chars,
        cjk_chars: e.cjk_chars,
        ascii_words: e.ascii_words,
        bytes: e.bytes,
    }
}

#[napi]
pub fn estimate_tokens_buffer_fast(buf: Buffer) -> JsTokenEstimate {
    let input = String::from_utf8_lossy(buf.as_ref());
    let e = estimate_tokens(&input);
    JsTokenEstimate {
        tokens: e.tokens,
        chars: e.chars,
        cjk_chars: e.cjk_chars,
        ascii_words: e.ascii_words,
        bytes: e.bytes,
    }
}
