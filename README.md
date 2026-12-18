# Lecture Relay

A small classroom app for sharing slides, following notes and telling a presenter when a topic needs another pass. Runs with Node.js and the browser. No packages, accounts or API keys required.

**Independent implementation.** Inspired by the classroom interactions in [buzzin on Devpost](https://devpost.com/software/remove-the-fuzz-with-buzz) by Santiago Aramayo Velasco, Gustavo Torres Murphy, Lucas Arano and Camilo Velez. The [original Vercel demo](https://buzzin-two.vercel.app/) belongs to that team. This repository contains new code written with OpenAI Codex. It has no affiliation with the original team and does not contain their source code or connect to their backend.

![Lecture Relay home and sample slide](preview.png)

## Try a sample in under a minute

[Download the ZIP](https://github.com/magisherzadcolet1-web/lecture-relay/archive/refs/heads/main.zip), extract it and open **index.html** in a modern browser. Choose **Try the demo**. Browse three sample slides, search for “pitch” and try the **I'm lost** button. This self-contained example only affects your browser.

## Run a live room

Use **Node.js 22 or newer**. In the extracted directory run

```sh
node server.mjs
```

1. Open [localhost:3000](http://127.0.0.1:3000/) in a regular browser window. Choose **Start a class**, enter a title and select **Start**.
2. Open the same address in a private window. Enter the six-character code as a student. To test another device, use a trusted network and a reachable host address as described below.
3. In the first window, choose a JPEG, PNG or WebP and select **Add slide**. Type a sentence and select **Share notes**. The first upload fills an empty opening slide. Later uploads add slides.
4. In the second window, flag a slide, search the notes and move between slides. Select **Latest slide** to resume following the presenter.
5. Choose **End class** as the presenter. The room becomes read-only until expiry.

### Optional browser features

- **Capture screen** shares one frame from the source you select and stops capture. Use only material you are allowed to share. Screen capture generally needs HTTPS or localhost.
- **Start dictation** appears in browsers with speech recognition support. It sends finalized sentences to the room. Speech processing may use your browser vendor's remote service. Obtain permission before using it. Adding a slide stops dictation. You can always type notes.
- Notes search is literal text matching. The prototype does not implement AI answers, QR scanning, automatic slide detection or persistent lecture accounts.

## Design and limits

The default server listens on 127.0.0.1 port 3000. You can set HOST and PORT before starting it. For a trusted private network, bind to the computer's LAN address and use that address on student devices. Plain HTTP does not encrypt traffic. Keep this prototype off the public internet and use non-sensitive sample data only.

Sessions stay in one server process for up to six hours from creation and disappear on restart. Anyone with a class code can read its slides and notes. Presenter controls use a token stored in the creating tab's session storage. A random session identifier limits duplicate feedback per slide, without requiring a student name. This is a convenience for demos, not a verified vote or a guarantee of anonymity.

The server accepts 64 concurrent rooms and 100 slides per room, with an 8 MiB room budget and 2 MiB per request. Browsers poll every 1.5 seconds using conditional requests. Images are resized locally and sent as JPEGs. A changed room returns its whole slide history. These choices favor a small workshop over large-scale deployment.

## Tests

```sh
node --test test.mjs
```

The tests use ephemeral local ports. They exercise classroom creation, presenter permissions, slide updates, deduplicated flags, expiry, closure and rejected inputs.
