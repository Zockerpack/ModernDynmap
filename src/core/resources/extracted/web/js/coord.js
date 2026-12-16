componentconstructors['coord'] = function(dynmap, configuration) {

	/* Mouse-pointer location readout: a compact card with one labelled cell per axis
	 * (X / Y / Z), plus optional chunk and region-file rows */
	var hidey = !!configuration.hidey;

	function cell(axis) {
		var el = $('<span/>').addClass('coord-cell');
		$('<span/>').addClass('coord-axis').text(axis).appendTo(el);
		var val = $('<span/>').addClass('coord-value').text('—').appendTo(el);
		return { el: el, val: val };
	}

	var Coord = L.Control.extend({
		options: { position: 'topleft' },

		onAdd: function(map) {
			this._container = L.DomUtil.create('div', 'coord-control');
			L.DomEvent.disableClickPropagation(this._container);
			var c = $(this._container);
			$('<div/>').addClass('coord-title').text(configuration.label || 'Location').appendTo(c);
			var row = $('<div/>').addClass('coord-row').appendTo(c);
			this.x = cell('X'); this.x.el.appendTo(row);
			if (!hidey) {
				this.y = cell('Y'); this.y.el.appendTo(row);
			}
			this.z = cell('Z'); this.z.el.appendTo(row);
			if (configuration['show-chunk'])
				this.chunk = $('<div/>').addClass('coord-extra').appendTo(c);
			if (configuration['show-mcr'])
				this.mcr = $('<div/>').addClass('coord-extra').appendTo(c);
			this.clear();
			return this._container;
		},

		show: function(loc) {
			$(this._container).removeClass('coord-idle');
			this.x.val.text(Math.round(loc.x));
			if (this.y)
				this.y.val.text(Math.round(loc.y));
			this.z.val.text(Math.round(loc.z));
			if (this.chunk)
				this.chunk.text('Chunk ' + Math.floor(loc.x / 16) + ', ' + Math.floor(loc.z / 16));
			if (this.mcr)
				this.mcr.text('r.' + Math.floor(loc.x / 512) + '.' + Math.floor(loc.z / 512) + '.mca');
		},

		clear: function() {
			$(this._container).addClass('coord-idle');
			this.x.val.text('—');
			if (this.y)
				this.y.val.text('—');
			this.z.val.text('—');
			if (this.chunk)
				this.chunk.text('Chunk —');
			if (this.mcr)
				this.mcr.text('r.—.mca');
		}
	});

	var coord = new Coord();
	dynmap.map.addControl(coord);
	dynmap.map.on('mousemove', function(mevent) {
		if(!dynmap.map) return;
		coord.show(dynmap.getProjection().fromLatLngToLocation(mevent.latlng, dynmap.world.sealevel + 1));
	});
	dynmap.map.on('mouseout', function() {
		if(!dynmap.map) return;
		coord.clear();
	});
};
