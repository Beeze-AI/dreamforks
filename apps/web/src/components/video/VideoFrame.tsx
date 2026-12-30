import * as Option from "effect/Option";
import { type RefObject, useEffect, useEffectEvent } from "react";

import { decodeFrameMessage, type FrameCommand, type FrameMessage } from "./videoFrameMessages";

export type VideoFrameRef = RefObject<HTMLIFrameElement | null>;

export function postToFrame(frame: VideoFrameRef, command: FrameCommand) {
  // The frame is sandboxed without an origin of its own, so no target origin can name it.
  frame.current?.contentWindow?.postMessage({ source: "dreamforks-panel", ...command }, "*");
}

/** A video's page at its own size, sealed off from this app. Everything goes through messages. */
export function VideoFrame({
  frame,
  src,
  title,
  onMessage,
}: {
  readonly frame: VideoFrameRef;
  readonly src: string;
  readonly title: string;
  readonly onMessage: (message: FrameMessage) => void;
}) {
  const receive = useEffectEvent((event: MessageEvent<unknown>) => {
    if (event.source === null || event.source !== frame.current?.contentWindow) return;
    const message = decodeFrameMessage(event.data);
    if (Option.isSome(message)) onMessage(message.value);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to messages from the sandboxed frame
  useEffect(() => {
    const view = frame.current?.ownerDocument.defaultView;
    if (!view) return;
    const listener = (event: MessageEvent<unknown>) => receive(event);
    view.addEventListener("message", listener);
    return () => view.removeEventListener("message", listener);
  }, [frame]);
  return (
    <iframe
      key={src}
      ref={frame}
      src={src}
      title={title}
      sandbox="allow-scripts"
      allow="autoplay *"
      tabIndex={-1}
      className="size-full border-0"
    />
  );
}
