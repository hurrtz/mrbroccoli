import AsyncStorage from "@react-native-async-storage/async-storage";
import { randomUUID } from "expo-crypto";
import {
  bindInstallation,
  invalidateInstallationBinding,
  readInstallationBinding,
} from "./installation";

import { modelSharingNeeds } from "./capabilities";
import { isRuntimeProviderId, RUNTIME_PROVIDER_IDS } from "../../constants/providers/runtimeState";
import { getOpenRouterHosts } from "../../constants/providers/openRouterHosts";
import type { Provider } from "../../types";
import {
  AI_SHARING_PURPOSES,
  needKey,
  type AiSharingPermissions,
  type AiSharingPurpose,
  type AiSharingSnapshot,
} from "./model";

const STORAGE_KEY = "@mrbroccoli/ai-sharing/v1";

export interface Policy {
  installation: string;
  permissions: AiSharingPermissions;
  bulkGrants: string[];
  councils: string[];
  hostGrants: string[];
  skippedOptional: string[];
  systemSpeech: NonNullable<AiSharingSnapshot["systemSpeech"]>;
}

let policy: Policy = {
  installation: "",
  permissions: {},
  bulkGrants: [],
  councils: [],
  hostGrants: [],
  skippedOptional: [],
  systemSpeech: {},
};
let snapshot: AiSharingSnapshot = {
  ready: false,
  permissions: {},
  pending: null,
};
let loading: Promise<void> | undefined;
let writes = Promise.resolve();
let bindingInvalidated = false;
const listeners = new Set<() => void>();
const revocations = new Map<string, number>();
type PolicyChange = (previous: Policy) => Policy;
// Apply withdrawals immediately, including while an older disk write settles.
const withdrawals = new Set<PolicyChange>();
function withWithdrawals(saved: Policy, applied?: PolicyChange) {
  let current = saved;
  for (const change of withdrawals) {
    if (change !== applied) current = change(current);
  }
  return current;
}
export const getPolicy = () => withWithdrawals(policy);
export const getAiSharingSnapshot = () => snapshot;
export function subscribeAiSharing(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
export function publishAiSharing(change: Partial<AiSharingSnapshot> = {}) {
  const { permissions, systemSpeech, bulkGrants } = getPolicy();
  let allModels: AiSharingSnapshot["allModels"];
  if (modelSharingNeeds.every((need) =>
    permissions[need.provider]?.[need.purpose] === "allowed" && bulkGrants.includes(needKey(need)),
  )) {
    allModels = "allowed";
  } else if (modelSharingNeeds.every(({ provider, purpose }) => permissions[provider]?.[purpose] === "denied")) {
    allModels = "denied";
  }
  snapshot = { ...snapshot, ...change, permissions, systemSpeech, allModels };
  listeners.forEach((listener) => listener());
}

function cleanPermissions(value: unknown): AiSharingPermissions {
  if (!value || typeof value !== "object") return {};
  const permissions: AiSharingPermissions = {};
  for (const [provider, purposes] of Object.entries(value)) {
    if (
      !isRuntimeProviderId(provider) ||
      !purposes ||
      typeof purposes !== "object"
    )
      continue;
    permissions[provider] = Object.fromEntries(
      AI_SHARING_PURPOSES.flatMap((purpose) => {
        const decision = purposes[purpose];
        return decision === "allowed" || decision === "denied"
          ? [[purpose, decision]]
          : [];
      }),
    );
  }
  return permissions;
}

async function loadPolicy() {
  const [raw, device] = await Promise.all([
    AsyncStorage.getItem(STORAGE_KEY),
    readInstallationBinding(),
  ]);
  let stored: Partial<Policy> | null = null;
  try {
    stored = raw ? JSON.parse(raw) : null;
  } catch {
    /* A damaged record grants nothing. */
  }
  if (device && stored?.installation === device) {
    policy = {
      installation: device,
      permissions: cleanPermissions(stored.permissions),
      bulkGrants: Array.isArray(stored.bulkGrants)
        ? stored.bulkGrants.filter((key) => typeof key === "string")
        : [],
      councils: Array.isArray(stored.councils)
        ? stored.councils.filter((key) => typeof key === "string")
        : [],
      hostGrants: Array.isArray(stored.hostGrants)
        ? stored.hostGrants.filter((key) => typeof key === "string")
        : [],
      skippedOptional: Array.isArray(stored.skippedOptional)
        ? stored.skippedOptional.filter((key) => typeof key === "string")
        : [],
      systemSpeech: Object.fromEntries(
        Object.entries(stored.systemSpeech ?? {}).filter(
          ([key, value]) =>
            /^(apple|android\.[a-zA-Z0-9_.]+)$/.test(key) &&
            ["allowed", "denied", "ask"].includes(value),
        ),
      ),
    };
  } else {
    // Keychain items can survive uninstall on iOS. A restored preferences file
    // can survive a move to another device. Both halves must match.
    const installation = randomUUID();
    await bindInstallation(installation);
    const fresh = {
      installation,
      permissions: {},
      bulkGrants: [],
      councils: [],
      hostGrants: [],
      skippedOptional: [],
      systemSpeech: {},
    };
    await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(fresh));
    policy = fresh;
  }
  publishAiSharing({
    ready: true,
    permissions: policy.permissions,
    systemSpeech: policy.systemSpeech,
  });
}

export function hydrateAiSharing(): Promise<void> {
  if (snapshot.ready) return Promise.resolve();
  loading ??= loadPolicy().finally(() => {
    loading = undefined;
  });
  return loading;
}

export function updatePolicy(change: PolicyChange, withdrawal = false) {
  const write = writes.then(async () => {
    try {
      await hydrateAiSharing();
      const next = withWithdrawals(change(policy), change);
      await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      if (bindingInvalidated) {
        // Restore the binding only after the replacement policy is durable.
        await bindInstallation(next.installation);
        bindingInvalidated = false;
      }
      policy = next;
    } catch (error) {
      if (withdrawal) {
        policy = change(policy);
        bindingInvalidated = true;
        await invalidateInstallationBinding().catch(() => {});
      }
      throw error;
    } finally {
      withdrawals.delete(change);
      publishAiSharing();
    }
  });
  writes = write.catch(() => {});
  return write;
}

export function hasAiSharingPermission(
  provider: Provider,
  purpose: AiSharingPurpose,
  models?: string | readonly string[],
) {
  if (snapshot.permissions[provider]?.[purpose] !== "allowed") return false;
  if (provider !== "openrouter" || models === undefined) return true;
  const hosts = getOpenRouterHosts(models);
  return (
    hosts.length > 0 &&
    (policy.bulkGrants.includes(needKey({ provider, purpose })) ||
      hosts.every((host) => policy.hostGrants.includes(host.slugs[0] + "/" + purpose)))
  );
}

export function revocationVersion(key: string) {
  return revocations.get(key) ?? 0;
}

function setDecision(
  keys: readonly string[],
  allowed: boolean | null,
  change: PolicyChange,
) {
  if (!allowed) {
    for (const key of keys) revocations.set(key, revocationVersion(key) + 1);
    withdrawals.add(change);
    publishAiSharing();
  }
  return updatePolicy(change, !allowed);
}

export function setBulkModelPolicy(allowed: boolean, stillRequested: () => boolean) {
  const keys = RUNTIME_PROVIDER_IDS.flatMap((provider) =>
    AI_SHARING_PURPOSES.map((purpose) => needKey({ provider, purpose })),
  );
  return setDecision(keys, allowed, (previous) => {
    if (!stillRequested()) return previous;
    const permissions: AiSharingPermissions = {};
    for (const { provider, purpose } of modelSharingNeeds) {
      (permissions[provider] ??= {})[purpose] = allowed ? "allowed" : "denied";
    }
    return {
      ...previous,
      permissions,
      bulkGrants: allowed ? modelSharingNeeds.map(needKey) : [],
      councils: [],
      hostGrants: [],
      skippedOptional: [],
    };
  });
}

export function setSystemSpeechPermission(id: string, allowed: boolean | null) {
  return setDecision([id], allowed, (previous) => ({
    ...previous,
    systemSpeech: {
      ...previous.systemSpeech,
      [id]: allowed === null ? "ask" : allowed ? "allowed" : "denied",
    },
  }));
}

export function getSystemSpeechName(id: string) {
  if (id === "apple") return "Apple Speech";
  const packageName = id.replace(/^android\./, "");
  // Display the exact installed service when its publisher is unknown.
  if (
    [
      "com.google.android.googlequicksearchbox",
      "com.google.android.tts",
      "com.google.android.as",
    ].includes(packageName)
  )
    return "Google";
  if (
    [
      "com.samsung.android.bixby.agent",
      "com.samsung.android.svoiceime",
    ].includes(packageName)
  )
    return "Samsung";
  return packageName;
}

export function setAiSharingPermission(
  provider: Provider,
  purpose: AiSharingPurpose,
  allowed: boolean | null,
) {
  return setDecision([needKey({ provider, purpose })], allowed, (previous) => ({
    ...previous,
    permissions: {
      ...previous.permissions,
      [provider]: {
        ...previous.permissions[provider],
        [purpose]:
          allowed === null ? undefined : allowed ? "allowed" : "denied",
      },
    },
    bulkGrants: previous.bulkGrants.filter((key) => key !== needKey({ provider, purpose })),
    hostGrants:
      !allowed && provider === "openrouter"
        ? previous.hostGrants.filter((key) => !key.endsWith("/" + purpose))
        : previous.hostGrants,
    skippedOptional: previous.skippedOptional.filter(
      (key) => !key.startsWith(needKey({ provider, purpose }) + "/"),
    ),
    councils:
      !allowed && (purpose === "council" || purpose === "prompt")
        ? previous.councils.filter(
            (group) => !group.split("/").includes(provider),
          )
        : previous.councils,
  }));
}
