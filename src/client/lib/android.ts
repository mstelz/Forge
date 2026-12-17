export const android = import.meta.env.MODE === "android";

let channel: MessagePort | undefined;
if (android) {
  window.addEventListener("message", event => {
    if (event.data !== "forge-native" || event.source !== null || event.ports.length !== 1) return;
    channel?.close();
    channel = event.ports[0]!;
    channel.onmessage = message => {
      if (message.data === "health-imported") {
        void import("../sync/reconcile").then(({ reconcileNow }) => reconcileNow());
      }
    };
  });
}

export function sendToAndroid(message: "server" | "health" | `export:${string}`) {
  if (!channel) throw new Error("Forge is still starting. Try again.");
  channel.postMessage(message);
}
