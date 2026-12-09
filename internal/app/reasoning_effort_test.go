package app

import "testing"

func TestExtractReasoningEffort(t *testing.T) {
	cases := []struct {
		name string
		req  map[string]interface{}
		want string
	}{
		{"empty", map[string]interface{}{}, ""},
		{"chat_effort", map[string]interface{}{"reasoning_effort": " Medium "}, "medium"},
		{"responses_effort", map[string]interface{}{"reasoning": map[string]interface{}{"effort": "HIGH"}}, "high"},
		{"thinking_enabled", map[string]interface{}{"thinking": map[string]interface{}{"type": "enabled"}}, "high"},
		{"thinking_disabled", map[string]interface{}{"thinking": map[string]interface{}{"type": "disabled"}}, "none"},
		{"precedence", map[string]interface{}{"reasoning_effort": "off", "reasoning": map[string]interface{}{"effort": "high"}}, "off"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := extractReasoningEffort(tc.req); got != tc.want {
				t.Fatalf("got %q, want %q", got, tc.want)
			}
		})
	}
}

func TestApplyReasoningEffort(t *testing.T) {
	carbon := ModelConfig{HexID: hexArgon4, Mode: 8}
	hydrogen := ModelConfig{HexID: hexHydrogen4, Mode: 1}
	neon := ModelConfig{HexID: hexNeon4, Mode: 3}
	imageTool := ModelConfig{HexID: hexFlash36, Mode: 1, Tool: toolImage}

	cases := []struct {
		name     string
		base     ModelConfig
		effort   string
		wantWire int
		wantThk  bool
	}{
		{"carbon_medium", carbon, "medium", thinkingMedium, false},
		{"carbon_high_uses_medium", carbon, "high", thinkingMedium, false},
		{"carbon_off_clears", ModelConfig{HexID: hexArgon4, Mode: 8, ThinkWire: thinkingMedium}, "off", thinkingNormal, false},
		{"hydrogen_medium", hydrogen, "medium", thinkingMedium, false},
		{"hydrogen_high", hydrogen, "high", thinkingExtended, true},
		{"hydrogen_none_clears", ModelConfig{HexID: hexHydrogen4, Mode: 1, Thinking: true}, "none", thinkingNormal, false},
		{"neon_high", neon, "high", thinkingExtended, true},
		{"empty_preserves_thinking", ModelConfig{HexID: hexHydrogen4, Mode: 1, Thinking: true}, "", thinkingExtended, true},
		{"media_tool_unchanged", imageTool, "high", thinkingNormal, false},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got := applyReasoningEffort(tc.base, tc.effort)
			if got.thinkWire() != tc.wantWire || got.Thinking != tc.wantThk {
				t.Fatalf("effort=%q: got thinkWire=%d Thinking=%v, want %d %v", tc.effort, got.thinkWire(), got.Thinking, tc.wantWire, tc.wantThk)
			}
		})
	}
}
