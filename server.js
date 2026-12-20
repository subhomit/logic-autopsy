import express from "express";
import multer from "multer";
import dotenv from "dotenv";
import { GoogleGenAI } from "@google/genai";

dotenv.config();

const app = express();
const upload = multer({ storage: multer.memoryStorage() });
const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });

const MODELS = ["gemini-3.5-flash-lite"];

app.use(express.static("public"));
app.use(express.json());

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function generateJsonWithFallback(contents) {
  let lastError;

  for (const model of MODELS) {
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        const response = await ai.models.generateContent({
          model,
          contents,
          config: {
            responseMimeType: "application/json",
          },
        });
        return JSON.parse(response.text);
      } catch (err) {
        lastError = err;
        const status = err?.status || err?.error?.code;
        const retryable = status === 503 || status === 429 || status === 500;
        console.warn(`[${model}] attempt ${attempt} failed (status: ${status})`);
        if (!retryable) break;
        await sleep(1200 * attempt);
      }
    }
  }

  throw lastError;
}

app.post("/api/autopsy", upload.single("image"), async (req, res) => {
  try {
    const question = req.body.question || "";
    const attempt = req.body.attempt || "";
    const file = req.file;

    if (!question && !attempt && !file) {
      return res.status(400).json({ error: "Provide a question, attempt, or photo." });
    }

    const prompt = `
You are "Why Was I Wrong?", a sharp, honest exam logic tutor.
Do NOT just dump a textbook solution first.
Analyze the student's work and return STRICT JSON with these exact keys:
{
  "verdict": "One punchy sentence summarizing the core mistake",
  "exact_break_point": "Where the reasoning first went off the rails",
  "cognitive_trap": "Short label like Sign Error, Misread Constraint, or Formula Mismatch",
  "roast_note": "2 short sentences, direct and slightly witty, no cruelty",
  "fix_steps": ["step 1", "step 2", "step 3"],
  "micro_question": "One short follow-up question to test the fix"
}

Question: ${question || "(see image)"}
Student attempt: ${attempt || "(see image)"}
`.trim();

    const contents = [prompt];

    if (file) {
      contents.push({
        inlineData: {
          data: file.buffer.toString("base64"),
          mimeType: file.mimetype,
        },
      });
    }

    const parsed = await generateJsonWithFallback(contents);
    res.json(parsed);
  } catch (err) {
    console.error(err);
    res.status(503).json({ error: "Gemini models are busy right now. Wait a few seconds and retry." });
  }
});

app.post("/api/grade", async (req, res) => {
  try {
    const { originalQuestion, cognitiveTrap, microQuestion, userAnswer } = req.body || {};

    if (!microQuestion || !userAnswer || !userAnswer.trim()) {
      return res.status(400).json({ error: "Type an answer to the micro-question first." });
    }

    const prompt = `
You are grading a student's follow-up micro-question in "Why Was I Wrong?".
Determine whether they actually fixed their earlier mistake.
Return STRICT JSON with these exact keys:
{
  "passed": true or false,
  "score_label": "PASSED" or "NEEDS RETRY",
  "feedback": "2 short sentences explaining why it passed or what still went wrong",
  "corrected_logic": "1 concise sentence showing the clean reasoning",
  "next_micro_question": "If passed is false, one simpler retry question; if passed is true, empty string"
}

Original question context: ${originalQuestion || "(from image)"}
Previous cognitive trap: ${cognitiveTrap || "Unknown"}
Micro-question asked: ${microQuestion}
Student's answer: ${userAnswer}
`.trim();

    const parsed = await generateJsonWithFallback([prompt]);
    res.json(parsed);
  } catch (err) {
    console.error(err);
    res.status(503).json({ error: "Grading is temporarily busy. Retry in a moment." });
  }
});

const PORT = process.env.PORT || 3000
app.listen(PORT, () => {
  console.log(`Running at http://localhost:${PORT}`);
});