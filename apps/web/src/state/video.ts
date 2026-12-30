import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcQueryAtomFamily,
} from "@t3tools/client-runtime/state/runtime";
import { WS_METHODS } from "@t3tools/contracts/rpc";

import { connectionAtomRuntime } from "../connection/runtime";

export const videoEnvironment = {
  list: createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
    label: "environment-data:video:list",
    tag: WS_METHODS.videoList,
    staleTimeMs: 0,
    idleTtlMs: 60_000,
  }),
  versions: createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
    label: "environment-data:video:versions",
    tag: WS_METHODS.videoVersions,
    staleTimeMs: 0,
    idleTtlMs: 60_000,
  }),
  restore: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:video:restore",
    tag: WS_METHODS.videoRestore,
  }),
};
