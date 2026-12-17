# Voice Drill

Call a phone number and get drilled on UPSC prelims by a real-time AI voice agent.

Voice Drill is a revision hotline for UPSC Civil Services and Indian Forest Service aspirants.
You dial in, pick a subject (polity, economy, geography, history, environment, or a mixed bag),
and the agent reads multiple-choice questions out loud. Answer by voice or keypad, get instant
feedback with a one-line explanation, and close with a session score and best streak.

Built for the **Twilio Voice AI Hackathon** on Devpost.

## Architecture

```
Caller's phone
      │  (PSTN)
      ▼
Twilio phone number  ──  TwiML <Connect><ConversationRelay url="wss://…/ws">
      │
      ▼  WebSocket (JSON events)
Voice Drill server (Node.js)
  ├── drill engine: question selection, answer parsing, scoring, streaks
  ├── speech handling: Twilio streams ASR transcripts in, TTS lines out
  ├── keypad: digits 1-4 answer, 5 repeats, 0 re-reads options, * gives the score
  └── optional LLM assist (GEMINI_API_KEY) for free-form caller remarks
```

- Twilio handles the phone leg, speech recognition and text-to-speech.
- This server runs the drill over the ConversationRelay WebSocket: `setup` / `prompt` / `dtmf`
  events come in; `text` tokens with `last: true` go out and are spoken.
- With no LLM key the engine runs fully deterministic, so the agent always works. With a
  Gemini key set, free-form caller remarks get a natural spoken reply instead of the
  standard re-prompt.

## Question bank

80 prelims-style MCQs in `questions/bank.js`, grouped by subject, each with a
voice-friendly one-line explanation. The deck reshuffles within a subject before recycling.

## Endpoints

| Route | What it does |
| --- | --- |
| `GET /twiml` | TwiML for a voice webhook: `<Connect><ConversationRelay>` pointing at `PUBLIC_WS_URL` |
| `WS /ws` | ConversationRelay event stream |
| `GET /health` | JSON health check |
| `/` | Landing page |

## Running it

```bash
npm install
npm start            # PORT defaults to 3000
```

Environment variables:

- `PUBLIC_WS_URL` — the public `wss://…/ws` URL Twilio should connect to (default: the request host)
- `WELCOME_GREETING` — override the opening line
- `GEMINI_API_KEY` — optional, enables natural replies to free-form remarks

## Wiring a Twilio number

1. Buy a voice-capable number in the Twilio console (trial credit covers it).
2. Create a TwiML App; set the voice request URL to `https://<host>/twiml`.
3. Point the number's voice webhook at the TwiML App.
4. Expose this server over HTTPS/WSS (any host works), set `PUBLIC_WS_URL` to its `wss://…/ws`.
5. Dial the number. Answer by voice ("option two") or keypad (2).

Note: trial accounts can only receive calls from verified caller IDs, so verify the
number you will call from in the console before demoing.

## License

MIT
