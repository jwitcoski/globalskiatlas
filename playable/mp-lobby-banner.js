(function () {
  if (new URLSearchParams(location.search).get("mp") === "1") return;

  const STATUS_URL = "https://mp.globalskiatlas.com/status";
  const LOBBY_URL = "https://mp.globalskiatlas.com/";
  let dismissed = false;
  let banner;

  function ensureBanner() {
    if (banner) return banner;
    const style = document.createElement("style");
    style.textContent = [
      "#mp-lobby-banner{position:fixed;z-index:220;top:0;left:0;right:0;display:none;align-items:center;justify-content:center;gap:10px;min-height:44px;padding:8px 52px 8px 12px;border-bottom:3px solid #23303a;background:#d7eee8;color:#23303a;font:18px 'Patrick Hand SC','Patrick Hand',cursive;text-align:center;box-shadow:0 3px 0 rgba(35,48,58,.25)}",
      "#mp-lobby-banner.show{display:flex}",
      "#mp-lobby-banner a{color:inherit;text-decoration:none;font:inherit}",
      "#mp-lobby-banner a:focus-visible,#mp-lobby-banner button:focus-visible{outline:3px solid #0f766e;outline-offset:2px}",
      "#mp-lobby-banner button{position:absolute;top:0;right:4px;width:44px;height:44px;border:0;background:transparent;color:#23303a;font:26px 'Patrick Hand SC',cursive;cursor:pointer}",
      "body.mp-lobby-banner-on #head{top:78px}",
      "body.mp-lobby-banner-on .dio-card{top:78px}",
      "@media (max-width:640px){body.mp-lobby-banner-on #head{top:64px}body.mp-lobby-banner-on .dio-card{top:64px}}",
    ].join("");
    document.head.appendChild(style);

    banner = document.createElement("div");
    banner.id = "mp-lobby-banner";
    banner.setAttribute("role", "status");
    banner.setAttribute("aria-live", "polite");

    const link = document.createElement("a");
    link.href = LOBBY_URL;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.id = "mp-lobby-banner-link";

    const close = document.createElement("button");
    close.type = "button";
    close.setAttribute("aria-label", "Hide multiplayer invite");
    close.textContent = "×";
    close.addEventListener("click", function () {
      dismissed = true;
      banner.classList.remove("show");
      document.body.classList.remove("mp-lobby-banner-on");
    });

    banner.appendChild(link);
    banner.appendChild(close);
    document.body.appendChild(banner);
    return banner;
  }

  function labelFor(data) {
    const players = data.players;
    if (data.phase === "countdown") {
      if (players === 1) return "A multiplayer race is starting. Click to join.";
      return players + " skiers are starting a multiplayer race. Click to join.";
    }
    if (players === 1) return "1 skier is waiting in the multiplayer lobby. Click to join.";
    return players + " skiers are waiting in the multiplayer lobby. Click to join.";
  }

  function update() {
    fetch(STATUS_URL, { cache: "no-store" })
      .then(function (r) {
        if (!r.ok) throw new Error("status not ok");
        return r.json();
      })
      .then(function (data) {
        const waiting = Boolean(data && data.waiting && data.players >= 1 && (data.phase === "lobby" || data.phase === "countdown"));
        if (!waiting) {
          dismissed = false;
          if (banner) banner.classList.remove("show");
          document.body.classList.remove("mp-lobby-banner-on");
          return;
        }
        if (dismissed) return;
        const el = ensureBanner();
        el.querySelector("#mp-lobby-banner-link").textContent = labelFor(data);
        el.classList.add("show");
        document.body.classList.add("mp-lobby-banner-on");
      })
      .catch(function () {
        if (banner) banner.classList.remove("show");
        document.body.classList.remove("mp-lobby-banner-on");
      });
  }

  if (document.body) update();
  else document.addEventListener("DOMContentLoaded", update);
  setInterval(update, 5000);
})();
