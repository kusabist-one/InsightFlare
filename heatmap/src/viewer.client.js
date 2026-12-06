/*
 * Kusabist Insight heatmap viewer. Loaded by the tag when the page is opened
 * with a view token (#ih=...). Draws the recorded clicks and scroll depth over
 * the page as it is laid out right now, so the picture always matches the
 * window size being looked at.
 */
(function () {
  var ENDPOINT = "__ENDPOINT__";
  var token = window.__insightHeatmapToken;
  if (!token || window.__insightHeatmapViewer) return;
  window.__insightHeatmapViewer = true;

  var state = { days: 30, mode: "click", data: null, error: null };
  var path = location.pathname.replace(/\/+$/, "") || "/";
  var deviceLabels = { mobile: "スマートフォン", tablet: "タブレット", desktop: "パソコン" };

  function device() {
    var w = window.innerWidth;
    return w < 768 ? "mobile" : w < 1024 ? "tablet" : "desktop";
  }
  function pageSize() {
    var root = document.documentElement;
    var body = document.body;
    return {
      width: Math.max(root.scrollWidth, body.scrollWidth, root.clientWidth),
      height: Math.max(root.scrollHeight, body.scrollHeight, root.clientHeight),
    };
  }

  // ── Layers ────────────────────────────────────────────────────────────
  var layer = document.createElement("div");
  layer.style.cssText = "position:absolute;left:0;top:0;pointer-events:none;z-index:2147483646;overflow:hidden";
  var canvas = document.createElement("canvas");
  canvas.style.cssText = "position:absolute;left:0;top:0;width:100%;height:100%;opacity:.78";
  var bands = document.createElement("div");
  bands.style.cssText = "position:absolute;left:0;top:0;width:100%;height:100%";
  layer.appendChild(canvas);
  layer.appendChild(bands);

  var host = document.createElement("div");
  host.style.cssText = "position:fixed;left:12px;right:12px;bottom:12px;z-index:2147483647;display:flex;justify-content:center;pointer-events:none";
  var shadow = host.attachShadow({ mode: "open" });
  // Sites with a strict Content-Security-Policy refuse <style> elements and
  // style="" attributes, but allow styles set through script objects.
  var sheet = new CSSStyleSheet();
  sheet.replaceSync(
    ".bar{pointer-events:auto;font:13px/1.5 system-ui,-apple-system,'Hiragino Sans','Noto Sans JP',sans-serif;color:#fafafa;background:#171717;border:1px solid #404040;border-radius:10px;padding:10px 14px;display:flex;flex-wrap:wrap;gap:8px 14px;align-items:center;max-width:920px;box-shadow:0 6px 24px rgba(0,0,0,.35)}" +
    "b{color:#70bffe;font-weight:600}.muted{color:#a1a1a1}" +
    "button,select{font:inherit;color:#fafafa;background:#262626;border:1px solid #525252;border-radius:6px;padding:3px 10px;cursor:pointer}" +
    "button[aria-pressed=true]{background:#01659e;border-color:#4aacf3}" +
    "button:focus-visible,select:focus-visible{outline:2px solid #70bffe;outline-offset:1px}" +
    ".err{color:#fe8b83}",
  );
  shadow.adoptedStyleSheets = [sheet];
  shadow.innerHTML =
    '<div class="bar" role="region" aria-label="ヒートマップ">' +
    "<b>ヒートマップ</b>" +
    '<span><button id="click" aria-pressed="true">クリック</button> <button id="scroll" aria-pressed="false">スクロール</button></span>' +
    '<label>期間 <select id="days"><option value="7">7日</option><option value="30" selected>30日</option><option value="90">90日</option></select></label>' +
    '<span id="stats" class="muted">読み込んでいます…</span>' +
    '<button id="close">閉じる</button>' +
    "</div>";
  var $ = function (id) {
    return shadow.getElementById(id);
  };

  // ── Data ──────────────────────────────────────────────────────────────
  function load() {
    state.data = null;
    state.error = null;
    render();
    var url =
      ENDPOINT + "/api/view?path=" + encodeURIComponent(path) + "&device=" + device() + "&days=" + state.days + "&t=" + encodeURIComponent(token);
    fetch(url)
      .then(function (response) {
        if (response.status === 401) throw new Error("表示用のリンクの期限が切れました。ダッシュボードから開き直してください。");
        if (!response.ok) throw new Error("データを読めませんでした（" + response.status + "）。");
        return response.json();
      })
      .then(function (data) {
        state.data = data;
        state.loadedFor = device();
        render();
      })
      .catch(function (error) {
        state.error = String(error.message || error);
        render();
      });
  }

  // ── Drawing ───────────────────────────────────────────────────────────
  function drawClicks(size) {
    // Half resolution is plenty for blurred spots and keeps tall pages cheap.
    var scale = Math.min(0.5, 12000 / size.height, 4000 / size.width);
    canvas.width = Math.max(1, Math.round(size.width * scale));
    canvas.height = Math.max(1, Math.round(size.height * scale));
    var ctx = canvas.getContext("2d");
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    var points = [];
    var missing = 0;
    var max = 0;
    var rects = {};
    state.data.clicks.forEach(function (row) {
      var selector = row[0];
      if (!(selector in rects)) {
        var el = null;
        try {
          el = document.querySelector(selector);
        } catch (error) {
          el = null;
        }
        var rect = el ? el.getBoundingClientRect() : null;
        rects[selector] = rect && rect.width && rect.height ? rect : null;
      }
      var r = rects[selector];
      if (!r) {
        missing += row[3];
        return;
      }
      points.push([
        (r.left + window.scrollX + ((row[1] + 0.5) / 10) * r.width) * scale,
        (r.top + window.scrollY + ((row[2] + 0.5) / 10) * r.height) * scale,
        row[3],
      ]);
      if (row[3] > max) max = row[3];
    });

    var radius = Math.max(10, 34 * scale);
    points.forEach(function (p) {
      var gradient = ctx.createRadialGradient(p[0], p[1], 0, p[0], p[1], radius);
      var alpha = Math.max(0.3, Math.min(1, p[2] / max));
      gradient.addColorStop(0, "rgba(0,0,0," + alpha + ")");
      gradient.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = gradient;
      ctx.fillRect(p[0] - radius, p[1] - radius, radius * 2, radius * 2);
    });

    // Turn the accumulated darkness into colour: blue (few) to red (many).
    if (points.length) {
      var image = ctx.getImageData(0, 0, canvas.width, canvas.height);
      var px = image.data;
      for (var i = 0; i < px.length; i += 4) {
        var a = px[i + 3];
        if (!a) continue;
        var t = a / 255;
        px[i] = t < 0.5 ? 0 : Math.round(510 * (t - 0.5));
        px[i + 1] = t < 0.5 ? Math.round(420 * t) : Math.round(210 * (1 - (t - 0.5) * 2) + 45);
        px[i + 2] = t < 0.5 ? 255 - Math.round(300 * t) : Math.round(105 * (1 - (t - 0.5) * 2));
        px[i + 3] = Math.min(255, 70 + a);
      }
      ctx.putImageData(image, 0, 0);
    }
    return missing;
  }

  function drawScroll(size) {
    var total = state.data.scroll.reduce(function (sum, n) {
      return sum + n;
    }, 0);
    bands.textContent = "";
    if (total) {
      var reached = total;
      for (var bucket = 0; bucket <= 20; bucket++) {
        // Share of page views whose deepest point was at or below this line.
        if (bucket > 0) reached -= state.data.scroll[bucket - 1];
        if (bucket % 2 !== 0 || bucket === 0) continue;
        var percent = Math.round((reached / total) * 100);
        var line = document.createElement("div");
        line.style.cssText =
          "position:absolute;left:0;right:0;top:" + ((bucket / 20) * size.height - 1) + "px;border-top:2px dashed rgba(74,172,243,.95)";
        var label = document.createElement("span");
        label.style.cssText =
          "position:absolute;right:8px;top:-26px;font:600 12px/1.6 system-ui,sans-serif;color:#fff;background:#01659e;border-radius:4px;padding:1px 8px";
        label.textContent = "ここまで見た人 " + percent + "%（ページの " + bucket * 5 + "%）";
        line.appendChild(label);
        bands.appendChild(line);
      }
    }
    return total;
  }

  function render() {
    var size = pageSize();
    layer.style.width = size.width + "px";
    layer.style.height = size.height + "px";
    $("click").setAttribute("aria-pressed", String(state.mode === "click"));
    $("scroll").setAttribute("aria-pressed", String(state.mode === "scroll"));
    canvas.style.display = state.mode === "click" ? "" : "none";
    bands.style.display = state.mode === "scroll" ? "" : "none";
    var stats = $("stats");
    stats.className = state.error ? "err" : "muted";
    if (state.error) {
      stats.textContent = state.error;
      return;
    }
    if (!state.data) {
      stats.textContent = "読み込んでいます…";
      return;
    }
    var text = deviceLabels[device()] + "の幅 · 表示 " + state.data.views + " 回";
    if (state.mode === "click") {
      var missing = drawClicks(size);
      text += " · クリック " + state.data.totalClicks + " 回";
      if (missing) text += "（今のページにない場所 " + missing + " 回）";
      if (!state.data.totalClicks) text += " · この条件のクリックは、まだありません";
    } else if (!drawScroll(size)) {
      text += " · この条件の記録は、まだありません";
    }
    stats.textContent = text;
  }

  // ── Wiring ────────────────────────────────────────────────────────────
  $("click").addEventListener("click", function () {
    state.mode = "click";
    render();
  });
  $("scroll").addEventListener("click", function () {
    state.mode = "scroll";
    render();
  });
  $("days").addEventListener("change", function (event) {
    state.days = Number(event.target.value);
    load();
  });
  $("close").addEventListener("click", function () {
    layer.remove();
    host.remove();
    history.replaceState(null, "", location.pathname + location.search);
  });
  var timer = null;
  window.addEventListener("resize", function () {
    clearTimeout(timer);
    timer = setTimeout(function () {
      // A different width class has its own data; the same class only needs redrawing.
      if (state.loadedFor && state.loadedFor !== device()) load();
      else render();
    }, 250);
  });

  function start() {
    document.body.appendChild(layer);
    document.body.appendChild(host);
    // Let late layout (fonts, images) settle before measuring.
    setTimeout(load, 300);
    window.addEventListener("load", function () {
      setTimeout(render, 300);
    });
  }
  if (document.body) start();
  else document.addEventListener("DOMContentLoaded", start);
})();
