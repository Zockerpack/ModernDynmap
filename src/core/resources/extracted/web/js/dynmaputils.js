var DynmapProjection = L.Class.extend({
	initialize: function(options) {
		L.Util.setOptions(this, options);
	},
	fromLocationToLatLng: function(location) {
		throw "fromLocationToLatLng not implemented";
	},
	fromLatLngToLocation: function(location) {
		return null;
	}
});

if (!Array.prototype.indexOf) { // polyfill for IE < 9
	    Array.prototype.indexOf = function (searchElement /*, fromIndex */ ) {
	        "use strict";
	        if (this === void 0 || this === null) {
	            throw new TypeError();
	        }
	        var t = Object(this);
	        var len = t.length >>> 0;
	        if (len === 0) {
	            return -1;
	        }
	        var n = 0;
	        if (arguments.length > 0) {
	            n = Number(arguments[1]);
	            if (n !== n) { // shortcut for verifying if it's NaN
	                n = 0;
	            } else if (n !== 0 && n !== (1 / 0) && n !== -(1 / 0)) {
	                n = (n > 0 || -1) * Math.floor(Math.abs(n));
	            }
	        }
	        if (n >= len) {
	            return -1;
	        }
	        var k = n >= 0 ? n : Math.max(len - Math.abs(n), 0);
	        for (; k < len; k++) {
	            if (k in t && t[k] === searchElement) {
	                return k;
	            }
	        }
	        return -1;
	    }
}

var DynmapLayerControl = L.Control.Layers.extend({
	getPosition: function() {
		return 'topleft';
	},
	
	// Function override to include pos
	addOverlay: function(layer, name, pos) {
		this._addLayer(layer, name, true, pos);
		this._update();
		return this;
	},
	
	// Function override to order layers by pos
	_addLayer: function (layer, name, overlay, pos) {
		var id = L.stamp(layer);

		this._layers[pos] = {
			layer: layer,
			name: name,
			overlay: overlay,
			id: id
		};

		if (this.options.autoZIndex && layer.setZIndex) {
			this._lastZIndex++;
			layer.setZIndex(this._lastZIndex);
		}
	}
});


var DynmapTileLayer = L.TileLayer.extend({
	_namedTiles: null,
	_cachedTileUrls: null,
	_loadQueue: null,
	_loadingTiles: null,

	initialize: function() {
		this._namedTiles = {};
		this._cachedTileUrls = {};
		this._loadQueue = [];
		this._loadingTiles = [];
		this._statusOverlay = null;
		this._tileStatus = {};
	},

	createTile: function(coords, done) {
		var me = this,
			tile = document.createElement('img');

  		if (this.options.crossOrigin || this.options.crossOrigin === '') {
  			tile.crossOrigin = this.options.crossOrigin === true ? '' : this.options.crossOrigin;
  		}

  		tile.alt = '';
  		tile.setAttribute('role', 'presentation');

  		//Dynmap - Tile names
  		tile.tileName = this.getTileName(coords);
  		tile.tileCoords = coords;
  		this._namedTiles[tile.tileName] = tile;

		//Dynmap - visualize this tile request on the map
		this.setTileStatus(tile.tileName, coords, 'request');

		tile.onload = function() {
			//Dynmap - a re-rendered image swapped in by updateNamedTile: already preloaded and
			//shown, so skip Leaflet's load handling (it would fade the tile in from black again)
			if (tile._dmSwap) {
				tile._dmSwap = false;
				var sw = tile.naturalWidth;
				me.setTileStatus(tile.tileName, tile.tileCoords, (sw == 1) ? 'queued' : ((sw == 2) ? 'nodata' : null));
				return;
			}
			me._tileOnLoad(done, tile);

			//Dynmap - Update load queue
			me._loadingTiles.splice(me._loadingTiles.indexOf(tile), 1);
			me._tickLoadQueue();

			//Dynmap - request finished: the server answers a missing tile with a tiny
			//placeholder (1px wide = render queued, 2px wide = no map data)
			var w = tile.naturalWidth;
			me.setTileStatus(tile.tileName, tile.tileCoords, (w == 1) ? 'queued' : ((w == 2) ? 'nodata' : null));
		};

		tile.onerror = function() {
			if (tile._dmSwap) {
				tile._dmSwap = false;
				return;
			}
			me._tileOnError(done, tile);

			//Dynmap - Update load queue
			me._loadingTiles.splice(me._loadingTiles.indexOf(tile), 1);
			me._tickLoadQueue();

			//Dynmap - request finished: drop its status marker
			me.setTileStatus(tile.tileName, tile.tileCoords, null);
		};

		//Dynmap - Queue for loading
		tile.url = this.getTileUrl(coords);
		this._loadQueue.push(tile);
		this._tickLoadQueue();

		return tile;
	},

	_abortLoading: function() {
		var tile;

		for (var i in this._tiles) {
			if (!Object.prototype.hasOwnProperty.call(this._tiles, i)) {
				continue;
			}

			tile = this._tiles[i];

			//Dynmap - remove namedTiles entry
			if (tile.coords.z !== this._tileZoom) {
				if (tile.loaded && tile.el && tile.el.tileName) {
					delete this._namedTiles[tile.el.tileName];
				}

				if(this._loadQueue.indexOf(tile.el) > -1) {
					this._loadQueue.splice(this._loadQueue.indexOf(tile.el), 1);
				}

				if(this._loadingTiles.indexOf(tile.el) > -1) {
					this._loadingTiles.splice(this._loadingTiles.indexOf(tile.el), 1);
				}
			}
		}

		L.TileLayer.prototype._abortLoading.call(this);
	},

	_removeTile: function(key) {
		var tile = this._tiles[key];

		if (!tile) {
			return;
		}

		//Dynmap - remove namedTiles entry
		var tileName = tile.el.tileName;

		if (tileName) {
			delete this._namedTiles[tileName];
			this.setTileStatus(tileName, null, null);
		}

		//Dynmap - remove from load queue
		if(this._loadingTiles.indexOf(tile.el) > -1) {
			this._loadingTiles.splice(this._loadingTiles.indexOf(tile.el), 1);
		}

		if(this._loadQueue.indexOf(tile.el) > -1) {
			this._loadQueue.splice(this._loadQueue.indexOf(tile.el), 1);
		}

		tile.el.onerror = null;
		tile.el.onload = null;

		L.TileLayer.prototype._removeTile.call(this, key);
	},

	getTileUrl: function(coords, timestamp) {
		return this.getTileUrlFromName(this.getTileName(coords), timestamp);
	},

	getTileUrlFromName(tileName, timestamp) {
		var url = this._cachedTileUrls[tileName];

		if (!url) {
			this._cachedTileUrls[tileName] = url = this.options.dynmap.getTileUrl(tileName);
		}
		if (typeof timestamp === 'undefined') {
		   timestamp = this.options.dynmap.inittime
		}
		if(typeof timestamp !== 'undefined') {
			url += (url.indexOf('?') === -1 ? '?timestamp=' + timestamp : '&timestamp=' + timestamp);
		}

		return url;
	},

	getProjection: function() {
		return this.projection;
	},

	_tickLoadQueue: function() {
		if (this._loadingTiles.length > 4) {
			return;
		}

		var next = this._loadQueue.shift();

		if (!next) {
			return;
		}

		this._loadingTiles.push(next);
		next.src = next.url;
	},

	getTileName: function(coords) {
		throw "getTileName not implemented";
	},

	updateNamedTile: function(name, timestamp) {
		var me = this,
			tile = this._namedTiles[name];

		if (!tile) {
			return;
		}
		var url = this.getTileUrlFromName(name, timestamp);

		//Tile still waiting for / loading its first image: just load the new URL instead
		if (!tile.complete || this._loadQueue.indexOf(tile) > -1 || this._loadingTiles.indexOf(tile) > -1) {
			tile.url = url;
			if (this._loadQueue.indexOf(tile) < 0)
				this._loadQueue.push(tile);
			this._tickLoadQueue();
			return;
		}

		//Shown tile: preload the new image off-screen (through the load queue), then swap it
		//in. The visible image is never blanked, so there is no black flash.
		var img = new Image();
		if (tile.crossOrigin !== null && tile.crossOrigin !== undefined)
			img.crossOrigin = tile.crossOrigin;
		img.url = url;
		var finish = function(ok) {
			img.onload = img.onerror = null;
			var i = me._loadingTiles.indexOf(img);
			if (i > -1)
				me._loadingTiles.splice(i, 1);
			me._tickLoadQueue();
			if (ok && me._namedTiles[name] === tile) {
				tile._dmSwap = true;
				tile.src = img.src;    /* from the browser cache - decoded instantly */
			}
		};
		img.onload = function() { finish(true); };
		img.onerror = function() { finish(false); };
		this._loadQueue.push(img);
		this._tickLoadQueue();
	},
	/* Tile status overlay - live feedback on what the map is doing per tile:
	 *   request: image requested from the server, response pending (blue, dashed)
	 *   queued:  tile not rendered yet - the server queued it for rendering (gray, dashed)
	 *   nodata:  nothing to render - chunks not generated: the tile is plain black (no overlay)
	 * Tiles being rendered right now come from the server ('rendering' push, orange) and
	 * are drawn by map.js. Request markers expire after 5s, in case a tile element is
	 * discarded during rapid pans without a load/error event. */
	tileStatusStyles: {
		request: { color: '#3b82f6', weight: 1, dashArray: '4 4', fillColor: '#3b82f6', fillOpacity: 0.12, className: 'dynmap-tilestatus dynmap-tilestatus-request' },
		queued: { color: '#94a3b8', weight: 1, dashArray: '2 6', fillColor: '#64748b', fillOpacity: 0.18, className: 'dynmap-tilestatus dynmap-tilestatus-queued' }
	},
	_tileBounds: function(coords) {
		var ts = this.getTileSize(),
			crs = this._map.options.crs;
		var ne = crs.pointToLatLng(L.point((coords.x + 1) * ts.x, coords.y * ts.y), coords.z),
			sw = crs.pointToLatLng(L.point(coords.x * ts.x, (coords.y + 1) * ts.y), coords.z);
		return (ne && sw) ? L.latLngBounds(sw, ne) : null;
	},
	setTileStatus: function(name, coords, state) {
		var me = this;
		var tile = this._namedTiles[name];
		if (tile)
			L.DomUtil[(state == 'nodata') ? 'addClass' : 'removeClass'](tile, 'dynmap-tile-nodata');
		if (state == 'nodata')
			state = null;    /* just black - no overlay */
		var old = this._tileStatus[name];
		if (old) {
			if (old.state === state)
				return;
			delete this._tileStatus[name];
			clearTimeout(old.timer);
			if (this._statusOverlay)
				this._statusOverlay.removeLayer(old.rect);
		}
		if (!state || !this._map || !coords)
			return;
		var bounds = this._tileBounds(coords);
		if (!bounds)
			return;
		if (!this._statusOverlay) {
			this._statusOverlay = L.layerGroup();
			if (this.options.dynmap.showTileStatus !== false)
				this._statusOverlay.addTo(this._map);
		}
		var style = $.extend({ interactive: false }, this.tileStatusStyles[state]);
		var rect = L.rectangle(bounds, style).addTo(this._statusOverlay);
		var timer = null;
		if (state == 'request')
			timer = setTimeout(function() { me.setTileStatus(name, null, null); }, 5000);
		this._tileStatus[name] = { state: state, rect: rect, timer: timer };
		/* Hard cap on the marker count (rapid panning can leave stale request markers) */
		var cnt = 0;
		for (var n in this._tileStatus) cnt++;
		if (cnt > 600)
			this.clearTileStatus();
	},
	/* Server push: this tile cannot be rendered (no chunk data) */
	markTileEmpty: function(name) {
		var tile = this._namedTiles[name];
		if (tile && tile.tileCoords)
			this.setTileStatus(name, tile.tileCoords, 'nodata');
	},
	showTileStatus: function(show) {
		if (!this._statusOverlay || !this._map)
			return;
		if (show)
			this._statusOverlay.addTo(this._map);
		else
			this._map.removeLayer(this._statusOverlay);
	},
	clearTileStatus: function() {
		for (var name in this._tileStatus) {
			clearTimeout(this._tileStatus[name].timer);
		}
		this._tileStatus = {};
		if (this._statusOverlay && this._map) {
			this._map.removeLayer(this._statusOverlay);
		}
		this._statusOverlay = null;
	},

	// Some helper functions.
	zoomprefix: function(amount) {
		return ' zzzzzzzzzzzzzzzzzzzzzzzzzz'.substr(0, amount);
	},

	getTileInfo: function(coords) {
		// zoom: max zoomed in = this.options.maxZoom, max zoomed out = 0
		// izoom: max zoomed in = 0, max zoomed out = this.options.maxZoom
		// zoomoutlevel: izoom < mapzoomin -> 0, else -> izoom - mapzoomin (which ranges from 0 till mapzoomout)
		var izoom = this._getZoomForUrl(),
			zoomoutlevel = Math.max(0, izoom - this.options.mapzoomin),
			scale = 1 << zoomoutlevel,
			x = scale * coords.x,
			y = scale * coords.y;

		return {
			prefix: this.options.prefix,
			nightday: (this.options.nightandday && this.options.dynmap.serverday) ? '_day' : '',
			scaledx: x >> 5,
			scaledy: y >> 5,
			zoom: this.zoomprefix(zoomoutlevel),
			zoomprefix: (zoomoutlevel==0)?"":(this.zoomprefix(zoomoutlevel)+"_"),
			x: x,
			y: y,
			fmt: this.options['image-format'] || 'png'
		};
	}
});

function loadjs(url, completed) {
	var script = document.createElement('script');
	script.setAttribute('src', url);
	script.setAttribute('type', 'text/javascript');
	var isloaded = false;
	script.onload = function() {
		if (isloaded) { return; }
		isloaded = true;
		completed();
	};

	// Hack for IE, don't know whether this still applies to IE9.
	script.onreadystatechange = function() {
		if (script.readyState == 'loaded' || script.readyState == 'complete')
			script.onload();
	};
	(document.head || document.getElementsByTagName('head')[0]).appendChild(script);
}

function loadcss(url, completed) {
	var link = document.createElement('link');
	link.setAttribute('href', url);
	link.setAttribute('rel', 'stylesheet');
	var isloaded = false;
	if (completed) {
		link.onload = function() {
			if (isloaded) { return; }
			isloaded = true;
			completed();
		};

		// Hack for IE, don't know whether this still applies to IE9.
		link.onreadystatechange = function() {
			link.onload();
		};
	}

	(document.head || document.getElementsByTagName('head')[0]).appendChild(link);
}

function splitArgs(s) {
	var r = s.split(' ');
	delete arguments[0];
	var obj = {};
	var index = 0;
	$.each(arguments, function(argumentIndex, argument) {
		if (!argumentIndex) { return; }
		var value = r[argumentIndex-1];
		obj[argument] = value;
	});
	return obj;
}

function swtch(value, options, defaultOption) {
	return (options[value] || defaultOption || function(){})(value);
}
(function( $ ){
	$.fn.scrollHeight = function(height) {
		return this[0].scrollHeight;
	};
})($);

function Location(world, x, y, z) {
	this.world = world;
	this.x = x;
	this.y = y;
	this.z = z;
}

function namedReplace(str, obj)
{
	var startIndex = 0;
	var result = '';
	while(true) {
		var variableBegin = str.indexOf('{', startIndex);
		var variableEnd = str.indexOf('}', variableBegin+1);
		if (variableBegin < 0 || variableEnd < 0) {
			result += str.substr(startIndex);
			break;
		}
		if (variableBegin < variableEnd) {
			var variableName = str.substring(variableBegin+1, variableEnd);
			result += str.substring(startIndex, variableBegin);
			result += obj[variableName];
		} else /* found '{}' */ {
			result += str.substring(startIndex, variableBegin-1);
			result += '';
		}
		startIndex = variableEnd+1;
	}
	return result;
}

function concatURL(base, addition) {
	if(base.indexOf('?') >= 0)
		return base + escape(addition);
	
	return base + addition;
}
