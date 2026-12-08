import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { createServer } from "node:http";

const HOST = "127.0.0.1:8765";
const ORIGIN = "http://" + HOST;
const apiKey = process.env.OPENAI_API_KEY?.trim();
const model = process.env.OPENAI_MODEL?.trim() || "gpt-4.1-mini";
const MAX_TEXT = 12_000;
const MAX_INSTRUCTION = 1_000;
const MAX_BODY = 80_000;
const TOKEN_LIFETIME = 15 * 60 * 1000;
const TOKEN_KEY = randomBytes(32);
const REQUEST_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

class RequestError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function signature(requestId, token) {
  return createHmac("sha256", TOKEN_KEY)
    .update(requestId + "." + token)
    .digest("base64url");
}

function createToken(requestId) {
  const token = (Date.now() + TOKEN_LIFETIME) + "." + randomBytes(16).toString("base64url");
  return token + "." + signature(requestId, token);
}

function validToken(requestId, token) {
  if (typeof token !== "string" || !/^\d{13}\.[\w-]{22}\.[\w-]{43}$/.test(token)) return false;
  const [expires, salt, mac] = token.split(".");
  if (Number(expires) <= Date.now()) return false;
  const expected = signature(requestId, expires + "." + salt);
  return timingSafeEqual(Buffer.from(mac), Buffer.from(expected));
}

function send(res, status, content, headers = {}) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    ...headers,
  });
  res.end(typeof content === "string" ? content : JSON.stringify(content));
}

function readJson(req) {
  if (Number(req.headers["content-length"]) > MAX_BODY) {
    req.resume();
    throw new RequestError(413, "The request is too large.");
  }

  return new Promise((resolve, reject) => {
    let length = 0;
    let oversized = false;
    const chunks = [];
    req.on("data", (chunk) => {
      if (oversized) return;
      length += chunk.length;
      if (length > MAX_BODY) {
        oversized = true;
        chunks.length = 0;
        reject(new RequestError(413, "The request is too large."));
      } else {
        chunks.push(chunk);
      }
    });
    req.on("end", () => {
      if (oversized) return;
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch {
        reject(new RequestError(400, "The request did not contain valid JSON."));
      }
    });
    req.on("error", () => reject(new RequestError(400, "The request was interrupted.")));
  });
}

function uniqueMatch(text, find) {
  const start = text.indexOf(find);
  return find.length > 0 && start >= 0 && text.indexOf(find, start + 1) < 0;
}

async function suggestEdit(text, instruction, connection) {
  if (!apiKey) {
    throw new RequestError(503, "Set OPENAI_API_KEY in the helper's environment and restart it.");
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 25_000);
  const stopOnClose = () => { if (!connection.writableEnded) controller.abort(); };
  connection.once("close", stopOnClose);
  let result;
  try {
    const upstream = await fetch("https://api.openai.com/v1/responses", {
      method: "POST",
      signal: controller.signal,
      redirect: "error",
      headers: {
        Authorization: "Bearer " + apiKey,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model,
        store: false,
        max_output_tokens: 2048,
        instructions: [
          "Suggest one focused writing edit matching the requested goal.",
          "Return find as a non-empty exact quote from the draft that occurs only once.",
          "Include surrounding text if needed to make the quote unique.",
          "Return replacement as non-empty text to put in its place, keeping useful context.",
          "Preserve the writer's meaning, facts, and voice unless the request changes them.",
          "If no edit would help, return two empty strings.",
        ].join(" "),
        input: JSON.stringify({ draft: text, goal: instruction || "Make a small change that improves clarity." }),
        text: {
          format: {
            type: "json_schema",
            name: "focused_edit",
            strict: true,
            schema: {
              type: "object",
              properties: { find: { type: "string" }, replacement: { type: "string" } },
              required: ["find", "replacement"],
              additionalProperties: false,
            },
          },
        },
      }),
    });
    if (!upstream.ok) {
      await upstream.body?.cancel();
      if (upstream.status === 401 || upstream.status === 403) {
        throw new RequestError(502, "OpenAI rejected the helper's credentials or model access.");
      }
      if (upstream.status === 429) {
        throw new RequestError(502, "OpenAI reported a rate or quota limit.");
      }
      throw new RequestError(502, "OpenAI could not process the request.");
    }
    result = await upstream.json();
  } catch (error) {
    if (error instanceof RequestError) throw error;
    if (controller.signal.aborted) throw new RequestError(504, "The OpenAI request stopped or timed out.");
    throw new RequestError(502, "The helper could not reach OpenAI or read its response.");
  } finally {
    clearTimeout(timeout);
    connection.off("close", stopOnClose);
  }

  let suggestion;
  try {
    if (result.status !== "completed") throw new Error();
    const output = result.output
      .filter((item) => item.type === "message")
      .flatMap((item) => item.content)
      .filter((part) => part.type === "output_text");
    if (output.length !== 1) throw new Error();
    suggestion = JSON.parse(output[0].text);
  } catch {
    throw new RequestError(422, "OpenAI did not return a complete edit. Try a smaller passage.");
  }

  const { find, replacement } = suggestion ?? {};
  if (find === "" && replacement === "") throw new RequestError(422, "OpenAI did not suggest a change.");
  if (typeof find !== "string" || find.length > MAX_TEXT || !uniqueMatch(text, find)) {
    throw new RequestError(422, "The suggested edit did not match a unique passage in the draft.");
  }
  if (typeof replacement !== "string" || !replacement.trim() || replacement.length > MAX_TEXT || replacement === find) {
    throw new RequestError(422, "OpenAI did not suggest usable replacement text.");
  }
  return { find, replacement };
}

function helperPage(requestId, nonce) {
  return '<!doctype html>' + `
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Human Writing · AI edit</title>
<style nonce="${nonce}">
:root { color-scheme: light dark; font-family: system-ui, sans-serif; }
body { max-width: 40rem; margin: 1.5rem auto; padding: 0 1rem 1.5rem; }
h1 { font-size: 1.55rem; margin: 0 0 .5rem; }
h2 { font-size: 1.1rem; margin: 1.25rem 0 .5rem; }
p { line-height: 1.45; margin: .5rem 0 .8rem; overflow-wrap: anywhere; }
label { display: block; font-weight: 600; margin: .65rem 0 .3rem; }
textarea { box-sizing: border-box; width: 100%; font: inherit; padding: .55rem; resize: vertical; }
button { font: inherit; padding: .55rem .8rem; margin: .65rem .4rem .15rem 0; cursor: pointer; }
button:disabled { cursor: default; }
[hidden] { display: none !important; }
</style>
</head>
<body>
<main>
<h1>AI edit</h1>
<p id="status" role="status" aria-live="polite">Waiting for Human Writing…</p>
<section id="review" hidden>
<p id="origin"></p>
<label for="draft">Draft shared for this edit</label>
<textarea id="draft" rows="6" readonly></textarea>
<label for="goal">Writing instruction</label>
<textarea id="goal" rows="2" maxlength="${MAX_INSTRUCTION}"></textarea>
<p>Generate sends the draft and writing instruction to OpenAI.</p>
<button id="generate" type="button">Generate suggestion</button>
</section>
<section id="suggestion" hidden>
<h2>Review suggestion</h2>
<label for="find">Replace this passage</label>
<textarea id="find" rows="3" readonly></textarea>
<label for="replacement">With this text</label>
<textarea id="replacement" rows="4" maxlength="${MAX_TEXT}"></textarea>
<button id="apply" type="button">Use suggestion</button>
</section>
<button id="close" type="button">Close</button>
</main>
<script nonce="${nonce}">
"use strict";
const requestId = ${JSON.stringify(requestId)};
const requestToken = ${JSON.stringify(createToken(requestId))};
const openerWindow = window.opener;
const element = (id) => document.getElementById(id);
const status = element("status");
const generate = element("generate");
const apply = element("apply");
let sourceOrigin = "";
let sourceDraft = "";
let edit;
let readyTimer;
let readyTimeout;

function statusMessage(text) {
  status.textContent = text;
}

function liveOpener() {
  return openerWindow && !openerWindow.closed;
}

function ready() {
  if (!liveOpener()) {
    clearInterval(readyTimer);
    clearTimeout(readyTimeout);
    statusMessage("Open this window from the Human Writing extension or bookmarklet.");
    return;
  }
  try {
    openerWindow.postMessage({ kind: "human-writing/ready", requestId }, "*");
  } catch {
    statusMessage("Could not connect to the editor. Close this window and try again.");
  }
}

window.addEventListener("message", (event) => {
  const data = event.data;
  if (
    sourceOrigin || !event.isTrusted || !liveOpener() || event.source !== openerWindow ||
    (!/^https?:\\/\\//.test(event.origin) && !/^chrome-extension:\\/\\/[a-p]{32}$/.test(event.origin)) ||
    event.origin === location.origin ||
    data?.kind !== "human-writing/request" || data.requestId !== requestId
  ) return;

  sourceOrigin = event.origin;
  clearInterval(readyTimer);
  clearTimeout(readyTimeout);
  if (
    typeof data.text !== "string" || data.text.length === 0 || data.text.length > ${MAX_TEXT} ||
    typeof data.instruction !== "string" || data.instruction.length > ${MAX_INSTRUCTION}
  ) {
    statusMessage("The editor did not send a suitable passage. Select a shorter passage and reopen the helper.");
    return;
  }

  sourceDraft = data.text;
  element("draft").value = sourceDraft;
  element("goal").value = data.instruction;
  element("origin").textContent = "Editor: " + sourceOrigin;
  element("review").hidden = false;
  statusMessage("Review the text before requesting an edit.");
});

if (requestId && liveOpener()) {
  readyTimer = setInterval(ready, 600);
  readyTimeout = setTimeout(() => {
    clearInterval(readyTimer);
    statusMessage("The editor did not connect. Reopen the helper from Human Writing.");
  }, 15_000);
  ready();
} else {
  statusMessage("Open this window from the Human Writing extension or bookmarklet.");
}

generate.addEventListener("click", async (event) => {
  if (!event.isTrusted || (navigator.userActivation && !navigator.userActivation.isActive) || !sourceDraft) return;
  if (!liveOpener()) {
    statusMessage("The editor connection has closed. Reopen the helper from Human Writing.");
    return;
  }

  generate.disabled = true;
  element("goal").readOnly = true;
  element("suggestion").hidden = true;
  edit = undefined;
  statusMessage("Waiting for OpenAI…");
  try {
    const response = await fetch("/suggest", {
      method: "POST",
      mode: "same-origin",
      cache: "no-store",
      redirect: "error",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ requestId, requestToken, text: sourceDraft, instruction: element("goal").value }),
    });
    const value = await response.json();
    if (!response.ok) throw new Error(value.error || "The helper could not get an edit.");
    edit = value;
    element("find").value = edit.find;
    element("replacement").value = edit.replacement;
    element("suggestion").hidden = false;
    statusMessage("Review the suggested change before sending it to the editor.");
  } catch (error) {
    statusMessage(error.message || "The helper could not get an edit.");
  } finally {
    generate.disabled = false;
    element("goal").readOnly = false;
  }
});

apply.addEventListener("click", (event) => {
  if (!event.isTrusted || !edit) return;
  if (!liveOpener()) {
    statusMessage("The editor connection has closed. You can still copy the suggestion.");
    return;
  }
  const replacement = element("replacement").value;
  if (!replacement.trim() || replacement.length > ${MAX_TEXT} || replacement === edit.find) {
    statusMessage("Enter replacement text that changes the passage.");
    return;
  }

  try {
    openerWindow.postMessage({
      kind: "human-writing/result",
      requestId,
      find: edit.find,
      replacement,
    }, sourceOrigin);
    apply.disabled = true;
    statusMessage("Suggestion sent to the editor.");
  } catch {
    statusMessage("Could not reach the editor. You can still copy the suggestion.");
  }
});

element("close").addEventListener("click", () => window.close());
</script>
</body>
</html>`;
}

const server = createServer({
  requestTimeout: 15_000,
  headersTimeout: 5_000,
  keepAliveTimeout: 3_000,
}, async (req, res) => {
  try {
    if (req.headers.host !== HOST) throw new RequestError(403, "Use the helper's loopback address.");
    const url = new URL(req.url, ORIGIN);
    if (url.origin !== ORIGIN) throw new RequestError(403, "Invalid request address.");
    if (req.method === "GET" && url.pathname === "/") {
      const requestedId = url.searchParams.get("request") ?? "";
      const requestId = REQUEST_ID.test(requestedId) ? requestedId : "";
      const nonce = randomBytes(16).toString("base64");
      send(res, 200, helperPage(requestId, nonce), {
        "Content-Type": "text/html; charset=utf-8",
        "Content-Security-Policy": "default-src 'none'; script-src 'nonce-" + nonce + "'; style-src 'nonce-" + nonce + "'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
      });
      return;
    }

    if (req.method !== "POST" || url.pathname !== "/suggest" || url.search) {
      throw new RequestError(404, "This helper page was not found.");
    }
    if (req.headers.origin !== ORIGIN ||
        (req.headers["sec-fetch-site"] && req.headers["sec-fetch-site"] !== "same-origin")) {
      throw new RequestError(403, "Open the helper popup to request an edit.");
    }
    if (!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(req.headers["content-type"] ?? "")) {
      throw new RequestError(415, "The helper accepts JSON requests.");
    }
    const { requestId, requestToken, text, instruction } = (await readJson(req)) ?? {};
    if (typeof requestId !== "string" || !REQUEST_ID.test(requestId) || !validToken(requestId, requestToken)) {
      throw new RequestError(403, "Reopen the helper popup to request an edit.");
    }
    if (
      typeof text !== "string" || text.length === 0 || text.length > MAX_TEXT ||
      typeof instruction !== "string" || instruction.length > MAX_INSTRUCTION
    ) throw new RequestError(400, "Check the length of the passage and writing instruction.");

    send(res, 200, await suggestEdit(text, instruction, res));
  } catch (error) {
    if (res.destroyed || res.writableEnded) return;
    if (error instanceof RequestError) {
      send(res, error.status, { error: error.message });
    } else {
      send(res, 500, { error: "The helper could not process the request." });
    }
  }
});

server.on("error", (error) => {
  const hint = error.code === "EADDRINUSE" ? "Port 8765 is already in use." : "Check that loopback access is available.";
  console.error("Could not start the local AI edit helper. " + hint);
  process.exitCode = 1;
});
server.listen(8765, "127.0.0.1", () => {
  console.log("Local AI edit helper listening at " + ORIGIN + ".");
  if (!apiKey) console.error("Set OPENAI_API_KEY and restart the helper to generate suggestions.");
});
