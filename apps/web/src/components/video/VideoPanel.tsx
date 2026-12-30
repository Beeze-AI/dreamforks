import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { PreviewAnnotationPayload } from "@t3tools/contracts/ipc";
import { T, useGT } from "gt-react";
import { ClapperboardIcon } from "lucide-react";
import { useEffect, useEffectEvent, useState } from "react";

import { useEnvironmentQuery } from "~/state/query";
import { videoEnvironment } from "~/state/video";

import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "../ui/empty";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Spinner } from "../ui/spinner";
import { VideoWorkbench } from "./VideoWorkbench";

/** The thread's HyperFrames videos: watch one, point at an element, and compare its versions. */
export function VideoPanel({
  threadRef,
  revision,
  visible,
  onSendAnnotation,
}: {
  readonly threadRef: ScopedThreadRef;
  /** Changes when the agent may have changed files. */
  readonly revision: string | null;
  readonly visible: boolean;
  readonly onSendAnnotation: (annotation: PreviewAnnotationPayload, image: null) => void;
}) {
  const gt = useGT();
  const { environmentId, threadId } = threadRef;
  const list = useEnvironmentQuery(videoEnvironment.list({ environmentId, input: { threadId } }));
  const [chosen, setChosen] = useState<string | null>(null);
  const refreshList = useEffectEvent(() => list.refresh());
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- lists the videos again when the workspace changes while the tab is shown
  useEffect(() => {
    if (visible && revision !== null) refreshList();
  }, [revision, visible]);

  const videos = list.data?.videos ?? [];
  const video = videos.find(({ path }) => path === chosen) ?? videos[0];
  if (video === undefined) {
    return (
      <Empty>
        {list.data === null && list.error === null ? (
          <Spinner size="sm" />
        ) : (
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <ClapperboardIcon />
            </EmptyMedia>
            <EmptyTitle>
              {list.error === null ? <T>No videos yet</T> : <T>Could not list videos</T>}
            </EmptyTitle>
            <EmptyDescription>
              {list.error ?? (
                <T>Ask the agent to make a HyperFrames video in this project. It opens here.</T>
              )}
            </EmptyDescription>
          </EmptyHeader>
        )}
      </Empty>
    );
  }
  return (
    <VideoWorkbench
      key={video.path}
      threadRef={threadRef}
      path={video.path}
      revision={revision}
      visible={visible}
      onSendAnnotation={onSendAnnotation}
      picker={
        videos.length === 1 ? (
          <span className="min-w-0 truncate px-1 text-muted-foreground text-xs" dir="ltr">
            {video.path}
          </span>
        ) : (
          <Select
            modal={false}
            value={video.path}
            onValueChange={(path) => setChosen(path)}
            items={videos.map(({ path }) => ({ value: path, label: path }))}
          >
            <SelectTrigger size="xs" variant="ghost" className="min-w-0" aria-label={gt`Video`}>
              <SelectValue />
            </SelectTrigger>
            <SelectPopup>
              {videos.map(({ path }) => (
                <SelectItem key={path} value={path}>
                  {path}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
        )
      }
    />
  );
}
