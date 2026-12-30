import { T, useGT } from "gt-react";
import { ChevronRightIcon, SendIcon, XIcon } from "lucide-react";
import { Fragment, useState } from "react";

import { Button } from "../ui/button";
import { Textarea } from "../ui/textarea";
import type { FrameHit } from "./videoFrameMessages";
import { elementLabel } from "./videoPanel.logic";

/** Says what is selected, lets the reader widen or narrow it, and takes the change to make. */
export function VideoPromptBox({
  hit,
  visible,
  canSend,
  onSelect,
  onClear,
  onSubmit,
}: {
  readonly hit: FrameHit;
  /** False while the selected element is not on screen at the current time. */
  readonly visible: boolean;
  readonly canSend: boolean;
  readonly onSelect: (index: number) => void;
  readonly onClear: () => void;
  readonly onSubmit: (prompt: string, submission: "attach" | "send") => void;
}) {
  const gt = useGT();
  const [prompt, setPrompt] = useState("");
  const submit = (submission: "attach" | "send") => {
    if (prompt.trim() === "") return;
    onSubmit(prompt, submission);
    setPrompt("");
  };
  return (
    <form
      className="flex flex-col gap-2 rounded-lg border bg-card p-2"
      onSubmit={(event) => {
        event.preventDefault();
        submit(canSend ? "send" : "attach");
      }}
    >
      <div className="flex min-w-0 items-center gap-0.5">
        <div className="flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto">
          {hit.chain
            .map((element, index) => ({ element, index }))
            .toReversed()
            .map(({ element, index }, position) => (
              <Fragment key={element.key}>
                {position > 0 ? (
                  <ChevronRightIcon className="size-3 shrink-0 text-muted-foreground" aria-hidden />
                ) : null}
                <Button
                  size="micro"
                  variant={index === hit.selected ? "secondary" : "ghost-muted"}
                  aria-pressed={index === hit.selected}
                  onClick={() => onSelect(index)}
                >
                  {elementLabel(element)}
                </Button>
              </Fragment>
            ))}
          {visible ? null : (
            <span className="shrink-0 px-1 text-muted-foreground text-xs">
              <T>Not on screen now</T>
            </span>
          )}
        </div>
        <Button size="icon-xs" variant="ghost" aria-label={gt`Clear selection`} onClick={onClear}>
          <XIcon />
        </Button>
      </div>
      <Textarea
        size="sm"
        rows={2}
        value={prompt}
        aria-label={gt`What to change`}
        placeholder={gt`Say what to change about this element`}
        onChange={(event) => setPrompt(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
          event.preventDefault();
          submit(canSend ? "send" : "attach");
        }}
      />
      <div className="flex justify-end gap-1.5">
        <Button
          size="sm"
          variant="outline"
          disabled={prompt.trim() === ""}
          onClick={() => submit("attach")}
        >
          <T>Add to chat</T>
        </Button>
        {canSend ? (
          <Button size="sm" type="submit" disabled={prompt.trim() === ""}>
            <SendIcon />
            <T context="verb, sends a message">Send</T>
          </Button>
        ) : null}
      </div>
    </form>
  );
}
