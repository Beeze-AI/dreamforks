<p align="center">
  <img src="./assets/dreamforks/icon-512.png" width="96" height="96" alt="DreamForks logo" />
</p>

<h1 align="center">DreamForks</h1>

<p align="center">Edit video by pointing at it. Your coding agent does the rest.</p>

> [!IMPORTANT]
> DreamForks is an **unofficial** project derived from the [T3 Code](https://github.com/pingdotgg/t3code) source code. It is not affiliated with, endorsed by, or maintained by T3 Tools, Inc.

DreamForks opens [HyperFrames](https://github.com/heygen-com/hyperframes) videos next to the agent that edits them.

- **Point and prompt.** Pause on a frame, click an element, and say what to change. The agent gets the file, the element, and the time.
- **Before and after.** Every agent turn is a version. Flip between two versions, or drag a split across the frame, with both in sync.
- **See what changed.** The timeline marks the seconds that differ and lists the elements that moved, so you can tell when an edit touched more than you asked for.
- **Go back.** Restore an earlier version of the video in one click.
- **Runs on your big machine.** The server and agents run on a remote computer. You watch from any browser.

Early work in progress.

## Run it

You need Node.js 26, pnpm, Git, and a signed-in agent such as Claude Code or Codex.

```bash
pnpm install
./node_modules/.bin/vp run dev --home-dir ~/.dreamforks
```

Add `--share` to open it from another device on your Tailscale network. Then add a project folder that contains a HyperFrames video, and open **Video** in the right panel. [`examples/moonrise`](./examples/moonrise) is a five-second film to try. Versions need the project to be a Git repository.

## Updating from T3 Code

```bash
git remote add upstream https://github.com/pingdotgg/t3code.git
git fetch upstream --tags
git merge <release tag>
```

DreamForks code lives in `apps/server/src/video`, `apps/web/src/components/video`, and `packages/contracts/src/video.ts`. The web build renames the product in `apps/web/vite/rebrand.ts`.

Other documents in this repository come from T3 Code and describe T3 Code.

## License

[MIT](./LICENSE). The original copyright notice is kept. T3 Code, T3 Connect, and T3 Tools are marks of T3 Tools, Inc. See [TRADEMARK.md](./TRADEMARK.md) for their policy.
