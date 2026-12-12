// World map of the "Where the devices come from" section.
// Choropleth on an Equal Earth projection: FDA-authorized AI devices by country of
// the applicant, or AI clinical trials by country of their sites (toggle).
// Data: CHART_DATA.worldMap (scripts/prepare_data.py) and WORLD_TOPO (data/world-110m.js).
// Helpers (tooltip, registration, tables) come from js/charts.js.

(function () {
  "use strict";

  var KIT = window.CHART_KIT;
  var DATA = window.CHART_DATA && window.CHART_DATA.worldMap;
  var TOPO = window.WORLD_TOPO;
  if (!KIT || !DATA || !TOPO || !window.d3 || !window.topojson) return;

  var fmt = KIT.fmt;
  var EASE = KIT.EASE;

  // Sequential ramp, one hue light -> dark (validated as an ordinal ramp:
  // monotone lightness, visible steps, light end >= 2:1 on white).
  var RAMP = ["#86b9f2", "#5499e8", "#2a78d6", "#1958ad", "#0d3b7a"];
  var NONE = "#e6ebef";   // no device / no trial: neutral grey, no hue

  var LAYERS = {
    devices: {
      key: "devices",
      title: "FDA-authorized AI devices, by country of the applicant",
      thresholds: [5, 20, 50, 100],      // 1-4, 5-19, 20-49, 50-99, 100+
      total: DATA.devicesTotal,
      unit: function (n) { return n === 1 ? "authorized AI device" : "authorized AI devices"; }
    },
    trials: {
      key: "trials",
      title: "AI clinical trials, by country of their sites",
      thresholds: [10, 50, 100, 300],    // 1-9, 10-49, 50-99, 100-299, 300+
      total: DATA.trialsTotal,
      unit: function (n) { return n === 1 ? "AI clinical trial" : "AI clinical trials"; }
    }
  };
  var layer = "devices";

  // Direct labels for the four leaders of each layer. [lon, lat] of the label
  // anchor and an optional offset (px) with a leader line for small countries.
  var LABEL_POS = {
    "840": { at: [-99, 39] },
    "156": { at: [104, 33] },
    "376": { at: [35, 31.4], off: [30, 22] },
    "250": { at: [2.4, 46.6], off: [-44, -4] },
    "380": { at: [12.8, 42.6], off: [-8, 34] },
    "792": { at: [35, 39.2] }
  };

  var byId = {};
  DATA.rows.forEach(function (r) { byId[r.id] = r; });

  var land = topojson.feature(TOPO, TOPO.objects.countries).features
    .filter(function (f) { return f.id !== "010"; }); // Antarctica: no data, a third of the map
  var borders = topojson.mesh(TOPO, TOPO.objects.countries, function (a, b) { return a !== b; });
  var dots = DATA.rows.filter(function (r) { return r.dot; });

  function scale(key) {
    return d3.scaleThreshold().domain(LAYERS[key].thresholds).range(RAMP);
  }
  function fill(r, key) {
    var n = r ? r[key] : 0;
    return n > 0 ? scale(key)(n) : NONE;
  }
  function binLabels(key) {
    var t = LAYERS[key].thresholds;
    var out = [{ label: "None", color: NONE }, { label: "1–" + fmt(t[0] - 1), color: RAMP[0] }];
    for (var i = 0; i < t.length - 1; i++) {
      out.push({ label: fmt(t[i]) + "–" + fmt(t[i + 1] - 1), color: RAMP[i + 1] });
    }
    out.push({ label: fmt(t[t.length - 1]) + " or more", color: RAMP[RAMP.length - 1] });
    return out;
  }
  function leaders(key) {
    return DATA.rows.filter(function (r) { return LABEL_POS[r.id] && r[key] > 0; })
      .sort(function (a, b) { return b[key] - a[key]; }).slice(0, 4);
  }

  function tooltipHtml(r) {
    var other = layer === "devices" ? "trials" : "devices";
    var lines = [];
    [layer, other].forEach(function (k, i) {
      var n = r ? r[k] : 0;
      var share = n ? " · " + KIT.pct(n / LAYERS[k].total * 100) + " of the total" : "";
      var text = fmt(n) + " " + LAYERS[k].unit(n) + share;
      lines.push(i === 0 ? "<b>" + text + "</b>" : text);
    });
    if (r && r.companies && r.companies.length) {
      lines.push("Main applicants: " + r.companies.map(function (c) {
        return KIT.escapeHtml(c[0]) + " (" + c[1] + ")";
      }).join(", "));
    }
    return lines;
  }

  // ---------- Legend (bins of the active layer) ----------
  function drawLegend() {
    var el = document.getElementById("legend-map");
    if (!el) return;
    el.innerHTML = "<span class=\"legend-title\">" + KIT.escapeHtml(LAYERS[layer].title) + "</span>" +
      binLabels(layer).map(function (e) {
        return "<span class=\"legend-item\"><span class=\"swatch swatch-square\" data-color=\"" + e.color + "\"></span>" +
          KIT.escapeHtml(e.label) + "</span>";
      }).join("");
    el.querySelectorAll("[data-color]").forEach(function (s) { s.style.background = s.dataset.color; });
  }

  // ---------- Map ----------
  var api = null; // set by the latest draw, used by the toggle

  function drawMap(el, width, animate) {
    var narrow = width < 560;
    var fc = { type: "FeatureCollection", features: land };
    var projection = d3.geoEqualEarth().fitWidth(width, fc);
    var path = d3.geoPath(projection);
    var b = path.bounds(fc);
    var height = Math.ceil(b[1][1] - b[0][1]) + 8;
    projection.fitExtent([[4, 4], [width - 4, height - 4]], fc);

    el.classList.add("map-wrap");
    var svg = d3.select(el).append("svg").attr("viewBox", [0, 0, width, height].join(" ")).attr("aria-hidden", "true");
    var zoomLayer = svg.append("g");

    var countries = zoomLayer.append("g").selectAll("path").data(land).join("path")
      .attr("class", "map-country")
      .attr("d", path)
      .on("pointerenter pointermove", function (event, f) {
        d3.select(this).classed("is-hover", true).raise();
        var r = byId[f.id];
        KIT.showTooltip(event, KIT.tip(KIT.escapeHtml(r ? r.name : f.properties.name), tooltipHtml(r)));
      })
      .on("pointerleave", function () {
        d3.select(this).classed("is-hover", false);
        KIT.hideTooltip();
      });

    zoomLayer.append("path").attr("class", "map-borders").attr("d", path(borders));

    // Places too small for a 1:110m map (Singapore, Hong Kong, Malta...): dots.
    var overlay = svg.append("g");
    var dotG = overlay.selectAll("g.map-dot").data(dots).join("g").attr("class", "map-dot")
      .on("pointerenter pointermove", function (event, r) {
        KIT.showTooltip(event, KIT.tip(KIT.escapeHtml(r.name), tooltipHtml(r)));
      })
      .on("pointerleave", KIT.hideTooltip);
    dotG.append("circle").attr("class", "map-dot-hit").attr("r", 9);
    var dotMarks = dotG.append("circle").attr("class", "map-dot-mark").attr("r", 4);

    var labelG = overlay.append("g").attr("class", "map-labels");
    var transform = d3.zoomIdentity;

    function place(lonlat) { return transform.apply(projection(lonlat)); }

    function positionOverlay() {
      dotG.attr("transform", function (r) { return "translate(" + place(r.dot) + ")"; });
      labelG.selectAll("g.map-label").each(function (r) {
        var pos = LABEL_POS[r.id];
        var p = place(pos.at);
        var off = pos.off || [0, 0];
        var g = d3.select(this);
        g.select("line").attr("x1", p[0]).attr("y1", p[1]).attr("x2", p[0] + off[0] * 0.8).attr("y2", p[1] + off[1] * 0.8);
        g.select("text").attr("transform", "translate(" + (p[0] + off[0]) + "," + (p[1] + off[1]) + ")");
      });
    }

    function drawLabels(key, fade) {
      var rows = narrow ? leaders(key).slice(0, 2) : leaders(key);
      var g = labelG.selectAll("g.map-label").data(rows, function (r) { return r.id; }).join(function (enter) {
        var e = enter.append("g").attr("class", "map-label");
        e.append("line").attr("class", "map-leader");
        var t = e.append("text").attr("text-anchor", function (r) {
          var off = LABEL_POS[r.id].off;
          return off && off[0] < -10 ? "end" : off && off[0] > 10 ? "start" : "middle";
        });
        t.append("tspan").attr("class", "map-label-name").attr("x", 0).attr("dy", "-0.15em");
        t.append("tspan").attr("class", "map-label-value").attr("x", 0).attr("dy", "1.15em");
        return e;
      });
      g.select("line").attr("display", function (r) { return LABEL_POS[r.id].off ? null : "none"; });
      g.select(".map-label-name").text(function (r) { return r.name; });
      g.select(".map-label-value").text(function (r) { return fmt(r[key]); });
      positionOverlay();
      if (fade) g.attr("opacity", 0).transition().delay(fade).duration(400).attr("opacity", 1);
    }

    function paint(key, mode) {
      if (mode === "sweep") {
        countries.attr("fill", NONE).transition()
          .delay(function (f) { return Math.max(0, path.centroid(f)[0] / width) * 900; })
          .duration(600).ease(EASE)
          .attr("fill", function (f) { return fill(byId[f.id], key); });
        dotMarks.attr("fill", NONE).transition().delay(function (r) { return projection(r.dot)[0] / width * 900; })
          .duration(600).attr("fill", function (r) { return fill(r, key); });
        drawLabels(key, 1300);
      } else if (mode === "fade") {
        countries.transition().duration(600).ease(EASE).attr("fill", function (f) { return fill(byId[f.id], key); });
        dotMarks.transition().duration(600).attr("fill", function (r) { return fill(r, key); });
        drawLabels(key, 300);
      } else {
        countries.attr("fill", function (f) { return fill(byId[f.id], key); });
        dotMarks.attr("fill", function (r) { return fill(r, key); });
        drawLabels(key, 0);
      }
    }

    // Zoom and pan: drag or pinch, the buttons, or ctrl + wheel (a plain wheel keeps scrolling the page).
    var zoom = d3.zoom().scaleExtent([1, 8])
      .translateExtent([[0, 0], [width, height]])
      .filter(function (event) { return event.type === "wheel" ? event.ctrlKey : !event.button; })
      .on("zoom", function (event) {
        transform = event.transform;
        zoomLayer.attr("transform", transform);
        positionOverlay();
      });
    svg.call(zoom);

    var controls = d3.select(el).append("div").attr("class", "map-zoom");
    [["+", "Zoom in", function () { svg.transition().duration(400).call(zoom.scaleBy, 2); }],
      ["−", "Zoom out", function () { svg.transition().duration(400).call(zoom.scaleBy, 0.5); }],
      ["⟲", "Reset the view", function () { svg.transition().duration(500).call(zoom.transform, d3.zoomIdentity); }]]
      .forEach(function (c) {
        controls.append("button").attr("type", "button").attr("aria-label", c[1]).attr("title", c[1])
          .text(c[0]).on("click", c[2]);
      });

    paint(layer, animate ? "sweep" : "static");
    api = { paint: paint };
  }

  // ---------- Toggle between the two layers ----------
  var buttons = document.querySelectorAll("#fig-world-map [data-layer]");
  buttons.forEach(function (btn) {
    btn.addEventListener("click", function () {
      if (btn.dataset.layer === layer) return;
      layer = btn.dataset.layer;
      buttons.forEach(function (b) {
        var on = b === btn;
        b.classList.toggle("is-active", on);
        b.setAttribute("aria-pressed", on ? "true" : "false");
      });
      drawLegend();
      if (api) api.paint(layer, window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "static" : "fade");
    });
  });

  drawLegend();
  KIT.addTable("fig-world-map", ["Country", "FDA-authorized AI devices (applicant)", "AI clinical trials (sites)"],
    DATA.rows.map(function (r) { return [r.name, fmt(r.devices), fmt(r.trials)]; }));
  KIT.register("chart-world-map", drawMap);
})();
