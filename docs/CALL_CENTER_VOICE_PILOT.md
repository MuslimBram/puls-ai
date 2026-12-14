# Twilio Voice AI pilot

Keep Voice AI disabled on customer lines until an end-to-end call passes on a dedicated test line. This flow is for Twilio ConversationRelay, not the non-Twilio provider adapters.

1. In a test workspace, connect a dedicated Twilio number to the staging `twilio-inbound-call` function. Deploy that function and `voice-ai-relay` together. Keep existing webhook signature verification enabled. Configure the line's `agent_forward_number` to the opted-in test operator's E.164 number, or have a test operator online in the same workspace. Do not forward to the Twilio line itself or to a number already forwarding into it.
2. Before enabling `voice_ai_enabled` on that **test line only**, verify that the Twilio account has ConversationRelay available and that the configured transcription model and synthetic voice support the desired language. Pulse's `sq-AL` label and Albanian prompts alone do not certify the audio path. Do not reuse a TTS voice ID from a different provider.
3. Call from a test device. Expect one virtual-assistant greeting. Ask an Albanian question with a known answer from the test business context. Check that the answer is audible, accurate and in Albanian. Say “Më lidh me një operator” and confirm the operator's device actually rings and that both sides can hear one another. Compare with an ordinary end, a missing or unavailable operator, and a relay failure. Do not send real customer data or enable recordings for the pilot.
4. Check the logs for the call and the voice session, keeping phone numbers and transcripts out of any public report. Record the provider, locale, model, tested phrases and actual results.

The handoff first uses the line's dedicated `human_handoff_number` if set, then the configured `agent_forward_number`, and otherwise an available Pulse browser operator in the same workspace. New handoff calls do not request recording. A signed, recognized relay failure also attempts the operator route without starting the AI again.

References: [Twilio ConversationRelay](https://www.twilio.com/docs/voice/conversationrelay/conversationrelay-noun) and [Twilio transfer callback](https://www.twilio.com/docs/conversation-intelligence-classic/conversation-relay-integration).
