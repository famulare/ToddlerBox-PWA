// An active worker has verified every cached asset before completing install.
export async function isOfflineShellReady() {
  const reg = await navigator.serviceWorker?.getRegistration("/");
  return reg?.active?.state === "activated";
}

export function startOffline(isIdle: () => boolean) {
  const workers = navigator.serviceWorker;
  let registration: ServiceWorkerRegistration | undefined;
  let finishActivation: (() => void) | undefined;
  let refreshNeeded = false, reloading = false;
  function atHome() {
    if (reloading || !isIdle() || document.hidden) return;
    if (refreshNeeded) { reloading = true; location.reload(); return; }
    const worker = registration?.waiting;
    if (!worker || worker.state === "redundant" || finishActivation) return;
    const channel = new MessageChannel();
    const onStateChange = () => {
      if (worker.state === "redundant") finish();
    };
    const finish = () => {
      if (finishActivation !== finish) return;
      finishActivation = undefined;
      worker.removeEventListener("statechange", onStateChange);
      channel.port1.close();
    };
    finishActivation = finish;
    worker.addEventListener("statechange", onStateChange);
    channel.port1.onmessage = finish;
    try {
      worker.postMessage("activateAtHome", [channel.port2]);
    } catch (error) {
      finish();
      channel.port2.close();
      console.warn("Could not request offline update", error);
    }
  }
  if (workers) {
    let previous = workers.controller;
    workers.addEventListener("controllerchange", () => {
      if (previous) refreshNeeded = true;
      previous = workers.controller;
      finishActivation?.();
      atHome();
    });
    workers.register("/sw.js", {updateViaCache: "none"}).then(reg => {
      registration = reg;
      function watchInstall() {
        reg.installing?.addEventListener("statechange", atHome);
        atHome();
      }
      reg.addEventListener("updatefound", watchInstall);
      watchInstall();
      document.addEventListener("visibilitychange", () => {
        if (!document.hidden) {
          atHome();
          if (navigator.onLine) reg.update().catch(console.warn);
        }
      });
    }).catch(console.warn);
  }
  return { atHome, activating: () => !!finishActivation || refreshNeeded };
}
