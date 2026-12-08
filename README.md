# Human Writing

Human Writing adds a variable typing rhythm to text entry, including pauses, backspaces, and corrections. The skill can also draft or revise prose before typing it.

## Codex skill

Download `human-writing.zip`. In ChatGPT, open **Plugins → Skills → Add** and upload the archive. In Codex, you can also extract the `human-writing` folder into `.agents/skills/` in your project.

Connect your browser extension and select the skill with your browser mention, such as `@Chrome`. Tell it which field to edit and give any pacing preferences, such as 70 WPM, a 1% typo rate, and a 5% deletion rate.

## Bookmarklet

Download `human-writing-bookmarklet.txt` and paste its full line into a new bookmark’s URL field. On a webpage, click inside a standard text input or textarea, then open the bookmark. Paste the text into the panel and choose the pace, correction rates, and thinking pauses. Click **Start** to type. Press **Esc** to pause.

Google Docs uses a canvas for the document body. To use the bookmarklet for a Docs draft, work in a standard webpage text box and paste the finished text into your document.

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
