/*
 * Server stats panel: a button at the top left of the map opens charts of the
 * samples recorded by the server once a minute (players, CPU, RAM, disk).
 * Shows one local calendar day; arrows step back / forward by day.
 */
function DynmapServerStats(dynmap) {
	var me = this;
	me.dynmap = dynmap;
	me.dayOffset = 0;    /* 0 = today, -1 = yesterday, ... */
	me.data = null;

	var Button = L.Control.extend({
		options: { position: 'topleft' },
		onAdd: function() {
			var c = L.DomUtil.create('div', 'dynmap-stats-control');
			$('<button type="button"/>').addClass('dynmap-stats-button').attr('title', 'Server stats')
				.html('<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 3v18h18"/><path d="M7 15l4-4 3 3 6-6"/></svg>')
				.on('click', function(e) { e.preventDefault(); me.toggle(); })
				.appendTo(c);
			L.DomEvent.disableClickPropagation(c);
			return c;
		}
	});
	new Button().addTo(dynmap.map);

	me.panel = $('<div/>').addClass('dynmap-stats-panel').hide().appendTo(dynmap.options.container);
	L.DomEvent.disableClickPropagation(me.panel[0]);
	L.DomEvent.disableScrollPropagation(me.panel[0]);
	var head = $('<div/>').addClass('dynmap-stats-head').appendTo(me.panel);
	$('<span/>').addClass('dynmap-stats-title').text('Server stats').appendTo(head);
	var nav = $('<div/>').addClass('dynmap-stats-nav').appendTo(head);
	me.prevBtn = $('<button type="button" title="Previous day">&#8249;</button>').on('click', function() { me.setDay(me.dayOffset - 1); }).appendTo(nav);
	me.dayLabel = $('<span/>').addClass('dynmap-stats-day').appendTo(nav);
	me.nextBtn = $('<button type="button" title="Next day">&#8250;</button>').on('click', function() { me.setDay(me.dayOffset + 1); }).appendTo(nav);
	me.todayBtn = $('<button type="button">Today</button>').on('click', function() { me.setDay(0); }).appendTo(nav);
	$('<button type="button" title="Close">&#215;</button>').addClass('dynmap-stats-close').on('click', function() { me.toggle(false); }).appendTo(head);
	me.status = $('<div/>').addClass('dynmap-stats-status').appendTo(me.panel);

	var GB = 1024 * 1024 * 1024;
	me.charts = [
		{ title: 'Players online', series: [{ i: 1, color: '#4ade80' }], fmt: function(v) { return Math.round(v); }, integer: true },
		{ title: 'CPU (server process, % of all cores)', series: [{ i: 2, color: '#60a5fa' }], max: 100, fmt: function(v) { return v.toFixed(1) + ' %'; } },
		{ title: 'RAM (JVM heap)', series: [{ i: 4, color: '#f59e0b', label: 'used' }, { i: 5, color: '#9aa1b2', label: 'max', dashed: true }], fmt: function(v) { return (v / GB).toFixed(2) + ' GB'; } },
		{ title: 'Disk (drive of the dynmap folder)', series: [{ i: 6, color: '#f472b6', label: 'used' }, { i: 7, color: '#9aa1b2', label: 'total', dashed: true }], fmt: function(v) { return (v / GB).toFixed(1) + ' GB'; } }
	];
	$.each(me.charts, function(n, c) {
		var box = $('<div/>').addClass('dynmap-stats-chart').appendTo(me.panel);
		var h = $('<div/>').addClass('dynmap-stats-chart-head').appendTo(box);
		$('<span/>').text(c.title).appendTo(h);
		c.valueEl = $('<span/>').addClass('dynmap-stats-value').appendTo(h);
		c.canvas = $('<canvas/>').appendTo(box)[0];
		$(c.canvas).on('mousemove', function(e) {
			var r = c.canvas.getBoundingClientRect();
			me.hoverX = (e.clientX - r.left) / r.width;
			me.drawAll();
		}).on('mouseleave', function() { me.hoverX = null; me.drawAll(); });
	});

	$(window).on('resize', function() { if (me.panel.is(':visible')) me.drawAll(); });
	/* the panel also resizes when the sidebar collapses / expands */
	if (window.ResizeObserver)
		new ResizeObserver(function() { if (me.panel.is(':visible')) me.drawAll(); }).observe(me.panel[0]);
	/* refresh the current day once a minute while open */
	setInterval(function() { if (me.panel.is(':visible') && me.dayOffset === 0) me.load(); }, 60000);
}

DynmapServerStats.prototype = {
	toggle: function(show) {
		if (show === undefined) show = !this.panel.is(':visible');
		this.panel.toggle(show);
		if (show) this.load();
	},
	setDay: function(off) {
		if (off > 0) off = 0;
		this.dayOffset = off;
		this.load();
	},
	dayStart: function() {
		var d = new Date();
		d.setHours(0, 0, 0, 0);
		d.setDate(d.getDate() + this.dayOffset);
		return d;
	},
	load: function() {
		var me = this;
		var start = me.dayStart();
		var end = new Date(start.getTime());
		end.setDate(end.getDate() + 1);
		me.from = start.getTime();
		me.to = end.getTime();
		me.dayLabel.text(me.dayOffset === 0 ? 'Today' : start.toLocaleDateString(undefined, { weekday: 'short', year: 'numeric', month: 'short', day: 'numeric' }));
		me.nextBtn.prop('disabled', me.dayOffset >= 0);
		me.todayBtn.prop('disabled', me.dayOffset >= 0);
		me.status.text('Loading...').show();
		var url = me.dynmap.options.url.serverstats;
		$.ajax({ url: url + (url.indexOf('?') < 0 ? '?' : '&') + 'from=' + me.from + '&to=' + me.to, dataType: 'json', cache: false })
			.done(function(res) {
				me.data = res;
				me.prevBtn.prop('disabled', !res.first || res.first >= me.from);
				if (!res.rows.length)
					me.status.text(res.first ? 'No data recorded on this day.' : 'No data recorded yet - samples are taken once a minute.').show();
				else
					me.status.hide();
				me.drawAll();
			})
			.fail(function() {
				me.data = null;
				me.status.text('Server stats are not available.').show();
				me.drawAll();
			});
	},
	drawAll: function() {
		var me = this;
		$.each(me.charts, function(n, c) { me.draw(c); });
	},
	draw: function(c) {
		var me = this, cv = c.canvas;
		var w = cv.clientWidth, h = cv.clientHeight, dpr = window.devicePixelRatio || 1;
		if (!w || !h) return;
		cv.width = w * dpr; cv.height = h * dpr;
		var g = cv.getContext('2d');
		g.setTransform(dpr, 0, 0, dpr, 0, 0);
		g.clearRect(0, 0, w, h);
		var padL = 52, padR = 8, padT = 6, padB = 18;
		var pw = w - padL - padR, ph = h - padT - padB;
		var rows = (me.data && me.data.rows) || [];
		var interval = (me.data && me.data.interval) || 60000;

		/* y range */
		var max = c.max || 0;
		if (!c.max) {
			$.each(rows, function(n, r) { $.each(c.series, function(m, s) { if (r[s.i] > max) max = r[s.i]; }); });
			max = max > 0 ? max * 1.1 : 1;
			if (c.integer) max = Math.max(1, Math.ceil(max));
		}
		var xOf = function(t) { return padL + (t - me.from) / (me.to - me.from) * pw; };
		var yOf = function(v) { return padT + ph - Math.max(0, v) / max * ph; };

		/* grid + labels */
		g.font = '10px system-ui, sans-serif';
		g.fillStyle = '#9aa1b2';
		g.strokeStyle = 'rgba(255,255,255,0.08)';
		g.lineWidth = 1;
		g.textAlign = 'right'; g.textBaseline = 'middle';
		for (var k = 0; k <= 4; k++) {
			var v = max * k / 4, y = Math.round(yOf(v)) + 0.5;
			g.beginPath(); g.moveTo(padL, y); g.lineTo(padL + pw, y); g.stroke();
			g.fillText(c.fmt(v), padL - 4, y);
		}
		g.textAlign = 'center'; g.textBaseline = 'top';
		for (var hr = 0; hr <= 24; hr += 3) {
			var x = Math.round(padL + hr / 24 * pw) + 0.5;
			g.beginPath(); g.moveTo(x, padT); g.lineTo(x, padT + ph); g.stroke();
			g.fillText((hr < 10 ? '0' : '') + hr + ':00', Math.min(Math.max(x, padL + 14), padL + pw - 14), padT + ph + 4);
		}

		/* series - break the line where samples are missing (server offline) */
		$.each(c.series, function(m, s) {
			g.strokeStyle = s.color; g.lineWidth = 1.5;
			g.setLineDash(s.dashed ? [4, 3] : []);
			g.beginPath();
			var prevT = null;
			$.each(rows, function(n, r) {
				var v = r[s.i];
				if (v < 0) { prevT = null; return; }
				var x = xOf(r[0]), y = yOf(v);
				if (prevT === null || r[0] - prevT > interval * 3) g.moveTo(x, y); else g.lineTo(x, y);
				prevT = r[0];
			});
			g.stroke();
		});
		g.setLineDash([]);

		/* hover: value at cursor, otherwise latest value */
		var pick = rows.length ? rows[rows.length - 1] : null;
		if (me.hoverX != null && rows.length) {
			var t = me.from + (me.hoverX * w - padL) / pw * (me.to - me.from), best = null;
			$.each(rows, function(n, r) { if (best === null || Math.abs(r[0] - t) < Math.abs(best[0] - t)) best = r; });
			pick = best;
			var hx = Math.round(xOf(pick[0])) + 0.5;
			g.strokeStyle = 'rgba(255,255,255,0.35)';
			g.beginPath(); g.moveTo(hx, padT); g.lineTo(hx, padT + ph); g.stroke();
			$.each(c.series, function(m, s) {
				if (pick[s.i] < 0) return;
				g.fillStyle = s.color;
				g.beginPath(); g.arc(hx, yOf(pick[s.i]), 3, 0, 2 * Math.PI); g.fill();
			});
		}
		if (pick) {
			var parts = $.map(c.series, function(s) {
				return pick[s.i] < 0 ? null : (s.label ? s.label + ' ' : '') + c.fmt(pick[s.i]);
			});
			var time = new Date(pick[0]).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
			c.valueEl.text(parts.join(' / ') + '  @ ' + time);
		} else {
			c.valueEl.text('');
		}
	}
};
