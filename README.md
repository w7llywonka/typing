# Human Writing

Human Writing adds a variable typing rhythm to text entry, including pauses, backspaces, and corrections. The skill can also draft or revise prose before typing it.

## Codex skill

Download `human-writing.zip`. In ChatGPT, open **Plugins → Skills → Add** and upload the archive. In Codex, you can also extract the `human-writing` folder into `.agents/skills/` in your project.

Connect your browser extension and select the skill with your browser mention, such as `@Chrome`. Tell it which field to edit and give any pacing preferences, such as 70 WPM, a 1% typo rate, and a 5% deletion rate.

## Google Docs Chrome extension

1. Download `human-writing-docs-extension.zip` and extract it. In desktop Chrome, open `chrome://extensions`, turn on **Developer mode**, and choose **Load unpacked**. Select the `docs-extension` folder that contains `manifest.json`.
2. Open a Google Doc you can edit and open **Human Writing for Google Docs** from Chrome’s Extensions menu. Paste your text into the side panel and set the pace.
3. Click **Start**. During the countdown, place your cursor in the document body or select the text you want to replace. Chrome shows a debugger notice while the extension sends the keys. **Stop** ends the run and keeps the text already entered.

Manual typing works locally. For AI editing, run the optional local helper below. With the Docs side panel open, copy a passage from the document, turn on **AI edit**, and paste the passage in the panel. Use **Find edit** to review a suggestion, then click **Type edit** and reselect the original passage during the countdown. The extension asks for clipboard access to verify the selected text before replacing it.

## Bookmarklet

Download `human-writing-bookmarklet.txt` and paste its full line into a new bookmark’s URL field. On a webpage, click inside a standard text input or textarea, then open the bookmark. Paste the text into the panel and choose the pace, correction rates, and thinking pauses. Click **Start** to type. Press **Esc** to pause.

Use the Google Docs Chrome extension above to type directly into the document body.

### Optional AI edit mode

AI edit is off when you open the bookmarklet. To use it, download `ai-edit-helper.mjs` to your computer and install Node.js 20.6 or later. Create a local `.env` file in the same folder with your OpenAI API key.

```dotenv
OPENAI_API_KEY=your_key_here
```

Run this command in that folder and keep the terminal open while you use AI edit.

```sh
node --env-file=.env ai-edit-helper.mjs
```

1. Select the text you want AI to review, or put the cursor in the text box to use its entire contents. Open the bookmarklet, turn on **AI edit**, and click **Find edit**.
2. In the local helper window, review the passage and optionally enter an instruction. **Generate suggestion** sends the displayed passage and instruction to OpenAI. The API key stays in the helper process.
3. Review the suggested passage and replacement, then choose **Use suggestion**. Back in the bookmarklet, click **Type edit** to apply it at your chosen speed. Turning **AI edit** off returns to pasting and typing locally.
