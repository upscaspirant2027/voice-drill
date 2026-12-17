// Voice Drill: a UPSC prelims revision hotline.
// A caller dials the Twilio number; ConversationRelay streams their speech here,
// this engine runs the drill and streams lines back for text-to-speech.
const express = require("express");
const http = require("http");
const { WebSocketServer } = require("ws");
const { BANK } = require("./questions/bank.js");

const PORT = process.env.PORT || 3000;
const app = express();
app.use(express.static("public"));

// ---------------------------------------------------------------- TwiML
app.get("/twiml", (req, res) => {
  const relay = (process.env.PUBLIC_WS_URL || `wss://${req.headers.host}/ws`);
  const greeting =
    process.env.WELCOME_GREETING ||
    "Hi! You have reached Voice Drill, your UPSC prelims revision hotline. " +
    "Which subject should we drill? Polity, economy, geography, history, environment, or a mixed bag?";
  res.type("text/xml").send(
`<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Connect>
    <ConversationRelay url="${relay}" welcomeGreeting="${greeting}" ttsLanguage="en-IN" transcriptionLanguage="en-IN" speechTimeout="auto" />
  </Connect>
</Response>`);
});

app.get("/health", (req, res) => res.json({ ok: true, questions: BANK.length }));

// ---------------------------------------------------------------- drill engine
const NUMBER_WORDS = {
  one: 0, two: 1, three: 2, four: 3, first: 0, second: 1, third: 2, fourth: 3,
  "option one": 0, "option two": 1, "option three": 2, "option four": 3,
  "option 1": 0, "option 2": 1, "option 3": 2, "option 4": 3,
  "number one": 0, "number two": 1, "number three": 2, "number four": 3,
  a: 0, b: 1, c: 2, d: 3,
};
const ORDINAL = ["first", "second", "third", "fourth"];

function sayOptions(q) {
  return q.options.map((o, i) => `Option ${NUMBER_WORDS_WORDS[i] || ORDINAL[i]}: ${o}.`).join(" ");
}
const NUMBER_WORDS_WORDS = ["one", "two", "three", "four"];

function shuffledIndices(pool) {
  const idx = pool.map((_, i) => i);
  for (let i = idx.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [idx[i], idx[j]] = [idx[j], idx[i]];
  }
  return idx;
}

class Drill {
  constructor(callSid) {
    this.callSid = callSid;
    this.subject = null;
    this.queue = [];
    this.pos = 0;
    this.score = 0;
    this.asked = 0;
    this.streak = 0;
    this.bestStreak = 0;
    this.current = null;
    this.awaiting = "subject";
    this.startedAt = new Date();
  }

  pool() {
    if (!this.subject || this.subject === "mixed") return BANK;
    return BANK.filter((q) => q.subject === this.subject);
  }

  setSubject(spoken) {
    const t = spoken.toLowerCase();
    const map = { polity: "polity", politics: "polity", "indian polity": "polity",
      economy: "economy", economics: "economy", geography: "geography",
      history: "history", environment: "environment", "ecology": "environment",
      "csat": "csat", reasoning: "csat", aptitude: "csat", maths: "csat",
      mixed: "mixed", mix: "mixed", "anything": "mixed", "everything": "mixed",
      "all": "mixed", "surprise": "mixed", "random": "mixed" };
    for (const key of Object.keys(map)) {
      if (t.includes(key)) { this.subject = map[key]; break; }
    }
    if (!this.subject) return null;
    this.queue = shuffledIndices(this.pool());
    this.pos = 0;
    return this.subject;
  }

  next() {
    const p = this.pool();
    if (this.pos >= this.queue.length) this.queue = shuffledIndices(p); // recycle
    this.current = p[this.queue[this.pos % this.queue.length]];
    this.pos++;
    this.asked++;
    this.awaiting = "answer";
    return `Question ${this.asked}. ${this.current.q} ${sayOptions(this.current)}`;
  }

  judge(spoken) {
    const q = this.current;
    const t = spoken.toLowerCase().trim();
    let picked = null;

    if (/\b(repeat|again|come again|say that again|pardon)\b/.test(t)) return { action: "repeat" };
    if (/\b(skip|next question|pass|don't know|do not know|no idea)\b/.test(t)) {
      const right = `The answer was option ${NUMBER_WORDS_WORDS[q.answer]}: ${q.options[q.answer]}. ${q.explain}`;
      this.streak = 0;
      return { action: "skipped", reply: `No worries. ${right} Moving on. ${this.next()}` };
    }
    if (/\b(bye|stop|quit|hang up|that's all|thats all|finish|end|summary|score)\b/.test(t)) return { action: "end" };

    // bare digit 1-4
    const digit = t.match(/(?:^|\s)([1-4])(?:\s|$|\.)/);
    if (digit) picked = parseInt(digit[1], 10) - 1;
    // number or ordinal words, longest match first
    if (picked === null) {
      const keys = Object.keys(NUMBER_WORDS).sort((a, b) => b.length - a.length);
      for (const k of keys) {
        if (t.includes(k)) { picked = NUMBER_WORDS[k]; break; }
      }
    }
    // fallback: match option text
    if (picked === null) {
      const norm = t.replace(/[^a-z0-9 ]/g, " ");
      picked = q.options.findIndex((o) => {
        const words = o.toLowerCase().replace(/[^a-z0-9 ]/g, " ").split(/\s+/).filter(w => w.length > 4);
        return words.length && words.some((w) => norm.includes(w));
      });
      if (picked === -1) picked = null;
    }

    if (picked === null) return { action: "unclear" };
    const correct = picked === q.answer;
    if (correct) { this.score++; this.streak++; this.bestStreak = Math.max(this.bestStreak, this.streak); }
    else this.streak = 0;
    const verdict = correct
      ? `Correct! ${q.explain}`
      : `Not quite. The answer is option ${NUMBER_WORDS_WORDS[q.answer]}: ${q.options[q.answer]}. ${q.explain}`;
    const pace = this.asked >= 10 ? "" : ` ${this.next()}`;
    return { action: correct ? "correct" : "wrong", reply: `${verdict}${pace}` };
  }

  summary() {
    const mins = Math.max(1, Math.round((Date.now() - this.startedAt) / 60000));
    const pct = this.asked ? Math.round((this.score / this.asked) * 100) : 0;
    return `That's a wrap. You answered ${this.asked} question${this.asked === 1 ? "" : "s"} and got ${this.score} right, ${pct} percent. Best streak, ${this.bestStreak}. ` +
      `About ${mins} minute${mins === 1 ? "" : "s"} on the line. Good luck with your preparation, and do drill again. Bye!`;
  }
}

// optional LLM polish: if a key is configured, use it for replies the rules could not parse
async function llmAssist(session, transcript) {
  const key = process.env.GEMINI_API_KEY;
  if (!key) return null;
  try {
    const prompt = `You are Voice Drill, a friendly UPSC prelims revision hotline on a phone call. ` +
      `Current question: "${session.current ? session.current.q : "none"}". Options: ${session.current ? session.current.options.join("; ") : "none"}. ` +
      `The caller said: "${transcript}". Reply in ONE short spoken sentence that either clarifies how to answer ` +
      `(say an option number: one to four, or say repeat, skip, or bye) or briefly engages with their remark and steers them back to the drill.`;
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${key}`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }] }),
    });
    const data = await res.json();
    const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
    return text ? text.trim().slice(0, 300) : null;
  } catch (e) { return null; }
}

// ---------------------------------------------------------------- websocket
const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: "/ws" });
const sessions = new Map();

wss.on("connection", (ws) => {
  let session = null;

  const send = (obj) => { if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(obj)); };
  const speak = (text) => send({ type: "text", token: text, last: true });

  ws.on("message", async (raw) => {
    let msg;
    try { msg = JSON.parse(raw.toString()); } catch { return; }

    if (msg.type === "setup") {
      session = new Drill(msg.callSid || "unknown");
      sessions.set(session.callSid, session);
      const subjectLine = "Which subject should we drill? Polity, economy, geography, history, environment, or a mixed bag?";
      speak(`Welcome to Voice Drill. ${subjectLine}`);
      return;
    }
    if (!session) return;

    if (msg.type === "dtmf") {
      const digit = (msg.digit || "").trim();
      if (session.awaiting === "subject") {
        const subjects = ["polity", "economy", "geography", "history", "environment", "mixed"];
        if (/[1-6]/.test(digit)) {
          const s = subjects[parseInt(digit, 10) - 1];
          session.setSubject(s);
          speak(`Great, ${s} it is. ${session.next()}`);
        }
      } else if (session.awaiting === "answer") {
        if (/[1-4]/.test(digit)) {
          const r = session.judge(NUMBER_WORDS_WORDS[parseInt(digit, 10) - 1]);
          if (r.reply) speak(r.reply);
        } else if (digit === "5" && session.current) {
          speak(`${session.current.q} ${sayOptions(session.current)}`);
        } else if (digit === "0" && session.current) {
          speak(sayOptions(session.current));
        } else if (digit === "*") {
          speak(session.summary());
          session.awaiting = "done";
        }
      }
      return;
    }

    if (msg.type === "prompt" && msg.last !== false) {
      const t = (msg.text || msg.utterance || "").trim();
      if (!t) return;

      if (session.awaiting === "subject") {
        if (/\b(bye|stop|quit|hang up)\b/i.test(t)) { speak(session.summary()); session.awaiting = "done"; return; }
        const s = session.setSubject(t);
        if (s) speak(`Great, ${s} it is. ${session.next()}`);
        else {
          const assist = await llmAssist(session, t);
          speak(assist || "Say a subject: polity, economy, geography, history, environment, or mixed. Or say bye to hang up.");
        }
        return;
      }

      if (session.awaiting === "answer") {
        const r = session.judge(t);
        if (r.action === "repeat") speak(`${session.current.q} ${sayOptions(session.current)}`);
        else if (r.action === "end") { speak(session.summary()); session.awaiting = "done"; }
        else if (r.action === "unclear") {
          const assist = await llmAssist(session, t);
          speak(assist || "I did not catch that. Say an option number from one to four, say repeat, skip, or bye.");
        }
        else speak(r.reply);
        return;
      }

      if (session.awaiting === "done" && /\b(again|more|one more|continue)\b/i.test(t)) {
        session.awaiting = "subject";
        speak("Which subject this time? Polity, economy, geography, history, environment, or a mixed bag?");
      }
    }
  });

  ws.on("close", () => { if (session) sessions.delete(session.callSid); });
});

server.listen(PORT, () => console.log(`Voice Drill listening on ${PORT}`));
