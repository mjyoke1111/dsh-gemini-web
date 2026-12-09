package app

import "strings"

// extractReasoningEffort reads the requested thinking effort from OpenAI Chat
// Completions (`reasoning_effort`), OpenAI Responses (`reasoning.effort`), or
// DeepSeek-style (`thinking.type`) request fields.
func extractReasoningEffort(req map[string]interface{}) string {
	if s := strings.TrimSpace(getStr(req, "reasoning_effort")); s != "" {
		return strings.ToLower(s)
	}
	if rm, ok := req["reasoning"].(map[string]interface{}); ok {
		if s := strings.TrimSpace(getStr(rm, "effort")); s != "" {
			return strings.ToLower(s)
		}
	}
	if tm, ok := req["thinking"].(map[string]interface{}); ok {
		switch strings.ToLower(strings.TrimSpace(getStr(tm, "type"))) {
		case "disabled", "off", "none":
			return "none"
		case "enabled", "adaptive":
			return "high"
		}
	}
	return ""
}

// applyReasoningEffort maps an OpenAI reasoning_effort value onto a resolved
// ModelConfig's thinking wire setting. Empty effort or media tool models are
// returned unchanged so existing `-thinking` model IDs keep their exact behavior.
func applyReasoningEffort(mc ModelConfig, effort string) ModelConfig {
	effort = strings.ToLower(strings.TrimSpace(effort))
	if effort == "" || mc.Tool > 0 {
		return mc
	}
	switch effort {
	case "none", "off", "0", "false":
		mc.Thinking = false
		mc.ThinkWire = 0
	case "minimal", "low", "medium":
		if mc.Mode == 8 || mc.Mode == 1 {
			// 4 Carbon (mode 8) and 4 Hydrogen (mode 1) both support the Medium
			// thinking wire tier (wire 4); Hydrogen Medium works without inner[49]=40.
			mc.Thinking = false
			mc.ThinkWire = thinkingMedium
		} else {
			mc.Thinking = true
			mc.ThinkWire = 0
		}
	case "high", "xhigh", "max", "on", "true":
		if mc.Mode == 8 {
			// Use working Medium thinking (wire 4) on mode 8 instead of wire 2,
			// which silently falls back to non-thinking when inner[49]=40 is set.
			mc.Thinking = false
			mc.ThinkWire = thinkingMedium
		} else {
			mc.Thinking = true
			mc.ThinkWire = 0
		}
	}
	return mc
}
