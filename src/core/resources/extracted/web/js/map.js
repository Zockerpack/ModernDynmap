"use strict";
//if (!console) console = { log: function() {} };

var componentconstructors = {};
var maptypes = {};
var map = null;	// Leaflet assumes top-level 'map'...

componentconstructors['testcomponent'] = function(dynmap, configuration) {
	console.log('initialize');
	$(dynmap).bind('worldchanged', function() { console.log('worldchanged'); });
	$(dynmap).bind('mapchanging', function() { console.log('mapchanging'); });
	$(dynmap).bind('mapchanged', function() { console.log('mapchanged'); });
	$(dynmap).bind('zoomchanged', function() { console.log('zoomchanged'); });
	$(dynmap).bind('worldupdating', function() { console.log('worldupdating'); });
	$(dynmap).bind('worldupdate', function() { console.log('worldupdate'); });
	$(dynmap).bind('worldupdated', function() { console.log('worldupdated'); });
	$(dynmap).bind('worldupdatefailed', function() { console.log('worldupdatefailed'); });
	$(dynmap).bind('playeradded', function() { console.log('playeradded'); });
	$(dynmap).bind('playerremoved', function() { console.log('playerremoved'); });
	$(dynmap).bind('playerupdated', function() { console.log('playerupdated'); });
};

function DynMap(options) {
	var me = this;
	if(me.checkForSavedURL())
		return;
	me.options = options;
	$.getJSON(me.formatUrl("configuration", { timestamp: me.lasttimestamp }), function(configuration) {
		if(configuration.error == 'login-required') {
			me.saveURL();
			window.location = 'login.html';
		}
		else if(configuration.error) {
			alert(configuration.error);
		}
		else {
			me.configure(configuration);
			me.initialize();
		}
	}, function(status, statusMessage) {
		alert('Could not retrieve configuration: ' + statusMessage);
	});
}
DynMap.prototype = {
	components: [],
	worlds: {},
	registeredTiles: [],
	players: {},
	
	lasttimestamp: new Date().getTime(), /* Pseudorandom - prevent cached '?0' */
	reqid: 0,
    servertime: 0,
    serverday: false,
    inittime: new Date().getTime(),
    
	followingPlayer: '',
	initfollow: null,
	
	missedupdates: 0,
	maxcount: -1,
	currentcount: 0,
	
	sidebar: null,
	sidebarPanel: null,
	playerlist: null,
	playerfield: null,
	layercontrol: undefined,
	
	nogui: false,
	
	formatUrl: function(name, options) {
		var url = this.options.url[name];
		$.each(options, function(n,v) {
			url = url.replace("{" + n + "}", encodeURIComponent(v));
		});
		return url;
	},
	configure: function(configuration) {
		var me = this;
		$.extend(me.options, configuration);

		/* Overworld first, then nether, then the end (stable within a group) */
		var envOrder = { normal: 0, nether: 1, the_end: 2 };
		me.options.worlds = $.map(me.options.worlds, function(w, i) { return { w: w, i: i }; })
			.sort(function(a, b) {
				var ea = envOrder.hasOwnProperty(a.w.environment) ? envOrder[a.w.environment] : 3;
				var eb = envOrder.hasOwnProperty(b.w.environment) ? envOrder[b.w.environment] : 3;
				return (ea - eb) || (a.i - b.i);
			})
			.map(function(e) { return e.w; });

		$.each(me.options.worlds, function(index, worldentry) {
			var world = me.worlds[worldentry.name] = $.extend({}, worldentry, {
				maps: {}
			});

			$.each(worldentry.maps, function(index, mapentry) {
				var map = $.extend({}, mapentry, {
					world: world,
					dynmap: me
				});
				map = world.maps[mapentry.name] = maptypes[mapentry.type](map);
				if(me.options.defaultmap && me.options.defaultmap == mapentry.name)
					world.defaultmap = map;
				world.defaultmap = world.defaultmap || map;
			});
			me.defaultworld = me.defaultworld || world;
		});
		var urlarg = me.getParameterByName('worldname');
		if(urlarg == "")
			urlarg = me.options.defaultworld || "";
		if(urlarg != "") {
		    me.defaultworld = me.worlds[urlarg] || me.defaultworld;
		}
		urlarg = me.getParameterByName('mapname');
		if(urlarg != "") {
			me.defaultworld.defaultmap = me.defaultworld.maps[urlarg] || me.defaultworld.defaultmap;
		}
		urlarg = me.getIntParameterByName('x');
		if(urlarg != null)
			me.defaultworld.center.x = urlarg;
		urlarg = me.getIntParameterByName('y');
		if(urlarg != null)
			me.defaultworld.center.y = urlarg;
		urlarg = me.getIntParameterByName('z');
		if(urlarg != null)
			me.defaultworld.center.z = urlarg;
		urlarg = me.getParameterByName('nogui');
		if(urlarg != "") {
			me.nogui = (urlarg == 'true');
		}
	},
	initialize: function() {
		var me = this;

		// Get a handle to the DOM element which acts as the overall container and apply a class of
		// "dynmap" to it.
		var container = $(me.options.container);
		container.addClass('dynmap');

		// Create a new container within the main container which actually holds the map. It needs a
		// class of "map".
		var mapContainer;
		(mapContainer = $('<div/>'))
			.addClass('map')
			.appendTo(container);

		// Set the title if the options specify one.
		if(me.options.title)
			document.title = me.options.title;

		// Try to set the default zoom level based on the URL parameter.
		var urlzoom = me.getIntParameterByName('zoom');
		if(urlzoom != null)
			me.options.defaultzoom = urlzoom;

		// Decide whether or not the layer control will be visible based on the URL parameter or
		// or fallback to the options
		var showlayerctl = me.getParameterByName('showlayercontrol');
		if(showlayerctl != "")
			me.options.showlayercontrol = showlayerctl;

		// If we still don't have a default zoom level, force it to be 1
		if(typeof me.options.defaultzoom == 'undefined')
			me.options.defaultzoom = 1;

		// Decide whether we should be following a given player or not based solely on URL parameter.
		var initfollowplayer = me.getParameterByName('playername');
		if(initfollowplayer != "")
			me.initfollow = initfollowplayer;

		var map = this.map = new L.Map(mapContainer.get(0), {
			zoom: me.options.defaultzoom,
			center: new L.LatLng(0, 0),
			zoomAnimation: true,
			zoomControl: false,
			attributionControl: false,
			crs: L.CRS.Simple,
			worldCopyJump: false
		});
		window.map = map; // Placate Leaflet need for top-level 'map'....

		/* Zoom levels: the whole levels, plus one half step between the two most zoomed-out
		 * ones (that jump felt too big). Snapping goes in the zoom direction, so buttons,
		 * keys and the wheel behave as before everywhere else, and the half step is never
		 * skipped when passing it. (At x.5 Leaflet shows the next level's tiles, scaled.) */
		map.options.zoomSnap = 0.5;
		map.options.zoomDelta = 0.5;
		map._limitZoom = function(z) {
			var min = this.getMinZoom(), max = this.getMaxZoom();
			if (!isFinite(min) || !isFinite(max) || (max <= min))
				return Math.max(min, Math.min(max, Math.round(z)));
			var half = min + 0.5;
			if (this._exactZoom && ((z === half) || (z === Math.round(z))))
				return Math.max(min, Math.min(max, z));    /* zoom slider: jump straight there */
			var cur = this._zoom;
			var eps = 1e-6;
			var r;
			if ((cur === undefined) || !isFinite(cur) || (Math.abs(z - cur) < eps)) {
				r = (Math.abs(z - half) < 0.25) ? half : Math.round(z);    /* nearest */
			}
			else if (z > cur) {
				r = (cur < half - eps) ? Math.min(half, z) : Math.ceil(z - eps);
				if ((cur < half - eps) && (z >= half))
					r = half;    /* zooming in from the outermost level: stop at the half step */
			}
			else {
				r = (cur > half + eps) && (z <= half) ? half : Math.floor(z + eps);
				if (z < half - eps && cur <= half + eps)
					r = min;
			}
			return Math.max(min, Math.min(max, r));
		};

		// Zoom control at bottom-right (offset clear of the sidebar via CSS)
		if (!me.nogui) {
			L.control.zoom({ position: 'bottomright' }).addTo(map);
			try {    /* optional - never let it break the page */
				me.createZoomBar().addTo(map);    /* added later = stacked above the buttons */
			} catch (e) {
				if (window.console) console.error('Zoom bar failed', e);
			}
		}

		// Overlay layer for live render feedback (tiles being rendered right now)
		me.renderLayer = L.layerGroup();

		map.on('zoomend', function() {
			$(me).trigger('zoomchanged');
		});

		/*google.maps.event.addListener(map, 'dragstart', function(mEvent) {
			me.followPlayer(null);
		});*/

		// Tile status overlay (requested / queued / no data / rendering) - user toggle, remembered
		me.showTileStatus = me.loadSetting('showTileStatus', true);
		if (me.showTileStatus)
			me.renderLayer.addTo(me.map);

		// Sidebar (docked right; the map area ends where it begins, so no control hides under it)
		var panel;
		var sidebar;
		var nopanel = (me.getParameterByName('nopanel') == 'true') || me.nogui;

		sidebar = me.sidebar = $('<div/>')
			.addClass('sidebar');

		var header = $('<div/>')
			.addClass('sidebar-header')
			.appendTo(sidebar);
		$('<div/>')
			.addClass('sidebar-brand')
			.append($('<span/>').addClass('sidebar-brand-name').text('Modern Dynmap'))
			.append($('<span/>').addClass('sidebar-brand-sub').text(me.options.title || ''))
			.appendTo(header);
		$('<button/>')
			.addClass('sidebar-toggle')
			.attr({ type: 'button', title: 'Hide panel', 'aria-label': 'Hide panel' })
			.click(function() { me.setSidebarCollapsed(true); })
			.appendTo(header);

		panel = me.sidebarPanel = $('<div/>')
			.addClass('panel')
			.appendTo(sidebar);

		if(!nopanel) {
			sidebar.appendTo(container);
			// Re-open button, shown on the map while the sidebar is collapsed
			$('<button/>')
				.addClass('sidebar-open')
				.attr({ type: 'button', title: 'Show panel', 'aria-label': 'Show panel' })
				.click(function() { me.setSidebarCollapsed(false); })
				.appendTo(container);
			// Narrow screens start with the panel collapsed
			var collapsed = me.loadSetting('sidebarCollapsed', window.innerWidth < 700);
			container.toggleClass('sidebar-collapsed', collapsed);
		}
		else {
			container.addClass('nopanel');
		}

		var worldsSection = $('<div/>')
			.addClass('sidepanel worldspanel');
		$('<div/>')
			.addClass('sidepanel-title')
			.text(me.options['msg-maptypes'])
			.appendTo(worldsSection);
		/* One tab per world, the selected world's maps below it */
		me.worldtabs = $('<div/>')
			.addClass('worldtabs')
			.attr('role', 'tablist')
			.appendTo(worldsSection);
		me.worldlist = $('<ul/>')
			.addClass('worldlist list')
			.appendTo(worldsSection);
		worldsSection.appendTo(panel);

		var envTitles = { normal: 'Overworld', nether: 'Nether', the_end: 'The End' };
		var envCount = {};
		$.each(me.worlds, function(index, world) {
			envCount[world.environment] = (envCount[world.environment] || 0) + 1;
		});

        var maplists = {};
		var worldsadded = {};
		$.each(me.worlds, function(index, world) {
			var maplist;
			world.element = $('<li/>')
				.addClass('world subsection')
				.append(maplist = $('<ul/>')
						.addClass('maplist sublist')
				)
				.data('world', world);
			/* Friendly tab name by dimension, unless several worlds share one */
			var tabtitle = (envTitles[world.environment] && (envCount[world.environment] == 1)) ? envTitles[world.environment] : world.title;
			world.tab = $('<button/>')
				.attr({ type: 'button', role: 'tab', title: world.title })
				.addClass('worldtab worldtab-' + (world.environment || 'other'))
				.text(tabtitle)
				.click(function() {
					me.showWorldTab(world);
					/* switch to the map shown last in that world (or its default) */
					if (me.world !== world)
						me.selectMap(world.lastmap || world.defaultmap);
				});
			maplists[world.name] = maplist;
		});

		$.each(me.worlds, function(index, world) {
			var maplist = maplists[world.name];

			$.each(world.maps, function(mapindex, map) {
				//me.map.mapTypes.set(map.world.name + '.' + map.name, map);
				var wname = world.name;
				if(map.options.append_to_world) {
					wname = map.options.append_to_world;
				}
				var mlist = maplists[wname];
				if(!mlist) {
					mlist = maplist;
					wname = world.name;
				}
				if(!worldsadded[wname]) {
					worldsadded[wname] = true;
				}

				var worldName = wname;
				var mapName = mapindex;
				if (worldName.endsWith('_nether') || (worldName == 'DIM-1')) {
				   worldName = 'nether';
				   mapName = (mapindex == 'nether') ? 'surface' : 'flat';
				}
				else if (worldName.endsWith('the_end') || (worldName == 'DIM1')) {
				   worldName = 'the_end';
				   mapName = (mapindex == 'the_end') ? 'surface' : 'flat';
				}
				else {
				    worldName = 'world';
				    mapName = [ 'surface', 'flat', 'biome', 'cave' ].includes(mapindex) ? mapindex : 'flat';
				}
				map.element = $('<li/>')
					.addClass('map item')
					.append($('<a/>')
							.attr({ title: map.options.title, href: '#' })
							.addClass('maptype')
							.css({ backgroundImage: 'url(' + (map.options.icon || ('images/block_' + worldName + '_' + mapName + '.png')) + ')' })
							.text(map.options.title)
					)
					.click(function() {
						me.selectMap(map);
					})
					.data('map', map)
					.appendTo(mlist);
			});
		});
		$.each(me.worlds, function(index, world) {
			if(worldsadded[world.name]) {
				world.element.hide().appendTo(me.worldlist);
				world.tab.appendTo(me.worldtabs);
			}
		});
		if (me.worldtabs.children().length < 2)
			me.worldtabs.hide();    /* a single world needs no tabs */
		
		var playersSection = $('<div/>')
			.addClass('sidepanel playerspanel');
		me.playerfield = $('<div/>')
			.addClass('sidepanel-title')
			.text(me.options['msg-players'])
			.appendTo(playersSection);
		me.playerlist = $('<ul/>')
			.addClass('playerlist list')
			.appendTo(playersSection);
		playersSection.appendTo(panel);

		// Tile status legend + toggle
		var statusSection = $('<div/>')
			.addClass('sidepanel tilestatuspanel');
		var statusTitle = $('<label/>')
			.addClass('sidepanel-title sidepanel-switch')
			.appendTo(statusSection);
		$('<span/>').text('Tile status').appendTo(statusTitle);
		$('<input/>')
			.attr({ type: 'checkbox' })
			.prop('checked', me.showTileStatus)
			.change(function() { me.setShowTileStatus(this.checked); })
			.appendTo(statusTitle);
		var legend = $('<ul/>').addClass('tilestatus-legend').appendTo(statusSection);
		$.each([
			[ 'request', 'Requested', 'Tile is being loaded from the server' ],
			[ 'rendering', 'Rendering', 'Server is rendering this tile right now' ],
			[ 'queued', 'Not rendered yet', 'Queued for rendering - fills in automatically' ]
		], function(i, e) {
			$('<li/>')
				.attr('title', e[2])
				.append($('<span/>').addClass('tilestatus-swatch tilestatus-swatch-' + e[0]))
				.append($('<span/>').text(e[1]))
				.appendTo(legend);
		});
		statusSection.appendTo(panel);

		// Credits
		$('<div/>')
			.addClass('sidebar-footer')
			.html('Modern Dynmap ' + me.options.dynmapversion + ' &middot; Minecraft 1.12.2 (Forge)<br/>' +
				'A fork of <a href="https://github.com/webbukkit/dynmap" target="_blank" rel="noopener">Dynmap</a> by mikeprimm &amp; contributors')
			.appendTo(sidebar);

		var alertbox = me.alertbox = $('<div/>')
			.addClass('alertbox')
			.hide()
			.appendTo(container);

		if((dynmapversion != me.options.coreversion) && (dynmapversion.indexOf("-Dev") < 0)) { // Disable on dev builds
			me.alertbox
				.text('Web files are not matched with plugin version: All files need to be same version (' + me.options.dynmapversion + ') - try refreshing browser cache (shift-reload)')
				.show();
			return;
		}

		me.initLogin();
		if (window.DynmapServerStats && !me.nogui && me.options.url.serverstats)
			new DynmapServerStats(me);

		me.selectMap(me.defaultworld.defaultmap);

		var componentstoload = 0;
		var configset = { };
		if (!me.nogui) {
			$.each(me.options.components, function(index, configuration) {
				if(!configset[configuration.type]) {
					configset[configuration.type] = [];
					componentstoload++;
				}
				configset[configuration.type].push(configuration);
			});
		}

		var tobeloaded = {};
		$.each(configset, function(type, configlist) {
		    tobeloaded[type] = true;
			loadjs('js/' + type + '.js', function() {
				var componentconstructor = componentconstructors[type];
				if (componentconstructor) {
					$.each(configlist, function(idx, configuration) {
						me.components.push(new componentconstructor(me, configuration));
					});
				} else {
					// Could not load component. We'll ignore this for the moment.
				}
				delete tobeloaded[type];
				componentstoload--;
				if (componentstoload == 0) {
					// Actually start updating once all components are loaded.
					if (me.options.websocketport > 0 && !me.options.jsonfile) {
						me.startWebSocket();
					}
					else {
						me.update();
						setTimeout(function() { me.update(); }, me.options.updaterate);
					}
				}
			});
		});
		if (me.nogui) {
		if (me.options.websocketport <= 0 || me.options.jsonfile) {
			setTimeout(function() { me.update(); }, me.options.updaterate);
		}
	}
		else {
			setTimeout(function() {
				$.each(configset, function(type, configlist) {
					if(tobeloaded[type]) {
						me.alertbox
							.text('Error loading js/' + type + '.js')
							.show();
					}
				});
				if(componentstoload > 0 && (me.options.websocketport <= 0 || me.options.jsonfile))
					setTimeout(function() { me.update(); }, me.options.updaterate);
			}, 15000);
		}
	},
	getProjection: function() { return this.maptype.getProjection(); },
	selectMapAndPan: function(map, location, completed) {
		if (!map) { throw "Cannot select map " + map; }
		var me = this;

		if (me.maptype === map) {
			return;
		}
		$(me).trigger('mapchanging');
		var mapWorld = map.options.world;
		var worldChanged = me.world !== map.options.world;
		var projectionChanged = (me.maptype && me.maptype.getProjection()) !== (map && map.projection);

		var prevzoom = me.map.getZoom();

		var prevworld = me.world;

		if(worldChanged) {	// World changed - purge URL cache (tile updates unreported for other worlds)
			me.registeredTiles = [];
		    me.inittime = new Date().getTime();
		}

		if(worldChanged && me.world) {
			me.world.lastcenter = me.maptype.getProjection().fromLatLngToLocation(me.map.getCenter(), 64);
		}

		if (me.maptype) {
			if (me.maptype.clearTileStatus)
				me.maptype.clearTileStatus();
			me.map.removeLayer(me.maptype);
		}

		var prevmap = me.maptype;

		me.world = mapWorld;
		me.maptype = map;

		if(me.maptype.options.maxZoom < prevzoom)
			prevzoom = me.maptype.options.maxZoom;
		me.map.options.maxZoom = me.maptype.options.maxZoom;
		me.map.options.minZoom = me.maptype.options.minZoom;

		if (projectionChanged || worldChanged || location) {
			var centerPoint;
			if(location) {
				centerPoint = me.getProjection().fromLocationToLatLng(location);
			}
			else if(worldChanged) {
				var centerLocation;
				if(mapWorld.lastcenter)
					centerLocation = mapWorld.lastcenter;
				else
					centerLocation = $.extend({ x: 0, y: 64, z: 0 }, mapWorld.center);
				centerPoint = me.getProjection().fromLocationToLatLng(centerLocation);
			}
			else {
				var prevloc = null;
				if(prevmap != null)
					prevloc = prevmap.getProjection().fromLatLngToLocation(me.map.getCenter(), 64);
				if(prevloc != null)
					centerPoint = me.getProjection().fromLocationToLatLng(prevloc);
				else
					centerPoint = me.map.getCenter();
			}
			me.map.setView(centerPoint, prevzoom, true);
		}
		else {
			me.map.setZoom(prevzoom);
		}
		me.map.addLayer(me.maptype);

		if (worldChanged) {
			$(me).trigger('worldchanged');
		}
		$(me).trigger('mapchanged');

		$('.map', me.worldlist).removeClass('selected');
		$(map.element).addClass('selected');
		map.options.world.lastmap = map;
		me.showWorldTab(map.options.world);
		me.updateBackground();


		if (completed) {
			completed();
		}
	},
	/* Show a world's tab (its map list); does not switch the map */
	showWorldTab: function(world) {
		var me = this;
		if (!world || !world.element)
			return;
		$.each(me.worlds, function(n, w) {
			if (!w.element) return;
			w.element.toggle(w === world);
			if (w.tab) w.tab.toggleClass('selected', w === world).attr('aria-selected', (w === world) ? 'true' : 'false');
		});
	},
	selectMap: function(map, completed) {
		this.selectMapAndPan(map, null, completed);
	},
	selectWorldAndPan: function(world, location, completed) {
		var me = this;
		if (typeof(world) === 'string') { world = me.worlds[world]; }
		if (me.world === world) {
			if(location) {
				var latlng = me.maptype.getProjection().fromLocationToLatLng(location);
				me.panToLatLng(latlng, completed);
			}
			else {
				if (completed) { completed(); }
			}
			return;
		}
		me.selectMapAndPan(world.defaultmap, location, completed);
	},
	selectWorld: function(world, completed) {
		this.selectWorldAndPan(world, null, completed);
	},
	panToLocation: function(location, completed) {
		var me = this;

		if (location.world) {
			me.selectWorldAndPan(location.world, location, function() {
				if(completed) completed();
			});
		}
	},
	panToLayerPoint: function(point, completed) {
		var me = this;
		var latlng = me.map.layerPointToLatLng(point);
		me.map.panToLatLng(latlng);
		if (completed) {
			completed();
		}
	},
	panToLatLng: function(latlng, completed) {
		this.map.panTo(latlng);
		if (completed) {
			completed();
		}
	},
	processUpdate: function(update) {
		var me = this;
		if (!update) {
			return;
		}
		me.alertbox.hide();

		if(update.error) {
			if(update.error == 'login-required') {
				me.saveURL();
				window.location = 'login.html';
			}
			else {
				alert(update.error);
			}
			return;
		}
		if (me.lasttimestamp == update.timestamp) { // Same as last update?
			return;
		}

		if (!me.options.jsonfile) {
			me.lasttimestamp = update.timestamp;
		}
		if(me.options.confighash != update.confighash) {
			window.location = me.getLink();
			return;
		}
		me.playerfield.text(me.options['msg-players'] + " [" + update.currentcount + "/" + me.options.maxcount + "]");

		me.servertime = update.servertime;
		var newserverday = (me.servertime > 23100 || me.servertime < 12900);
		if(me.serverday != newserverday) {
			me.serverday = newserverday;

			me.updateBackground();
			if(me.maptype.options.nightandday) {
				// Readd map.
				me.map.removeLayer(me.maptype);
				me.map.addLayer(me.maptype);
			}
		}

		var newplayers = {};
		$.each(update.players, function(index, playerUpdate) {
			var acct = playerUpdate.account;
			var player = me.players[acct];
			if (player) {
				me.updatePlayer(player, playerUpdate);
			} else {
				me.addPlayer(playerUpdate);
				if(me.initfollow && (me.initfollow == acct)) {
					me.followPlayer(me.players[acct]);
					me.initfollow = null;
				}
			}
			newplayers[acct] = player;
		});
		var acct;
		for(acct in me.players) {
			var player = me.players[acct];
			if(!(acct in newplayers)) {
				me.removePlayer(player);
			}
		}

		$.each(update.updates, function(index, update) {
			// Only handle updates that are actually new.
			if(!me.options.jsonfile || me.lasttimestamp <= update.timestamp) {
				$(me).trigger('worldupdate', [ update ]);

				swtch(update.type, {
					tile: function() {
						me.maptype.updateNamedTile(update.name, update.timestamp);
					},
					tileempty: function() {
						if (me.maptype.markTileEmpty)
							me.maptype.markTileEmpty(update.name);
					},
					playerjoin: function() {
						$(me).trigger('playerjoin', [ update.playerName ]);
					},
					playerquit: function() {
						$(me).trigger('playerquit', [ update.playerName ]);
					},
					component: function() {
						$(me).trigger('component.' + update.ctype, [ update ]);
					}
				});
			}
			/* remove older messages from chat*/
			//var timestamp = event.timeStamp;
			//var divs = $('div[rel]');
			//divs.filter(function(i){return parseInt(divs[i].attr('rel')) > timestamp+me.options.messagettl;}).remove();
		});

		$(me).trigger('worldupdated', [ update ]);

		me.lasttimestamp = update.timestamp;
		me.missedupdates = 0;
	},
	update: function() {
		var me = this;

		if (document.visibilityState === "hidden") {
			setTimeout(function() { me.update(); }, me.options.updaterate);
			return;
		}

		$(me).trigger('worldupdating');
		$.getJSON(me.formatUrl('update', { world: me.world.name, timestamp: me.lasttimestamp, reqid: me.reqid }), function(update) {
				me.reqid++; // Bump request ID always
				me.processUpdate(update);
				setTimeout(function() { me.update(); }, me.options.updaterate);
			}, function(status, statusText, request) {
				me.lasttimestamp--; // Avoid same TS URL
				me.missedupdates++;
				if(me.missedupdates > 2) {
					me.alertbox
						.text('Could not update map: ' + (statusText || 'Could not connect to server'))
						.show();
					$(me).trigger('worldupdatefailed');
				}
				setTimeout(function() { me.update(); }, me.options.updaterate);
			}
		);
	},
	startWebSocket: function() {
		var me = this;
		me.websocket = null;
		me.wsRetryDelay = 1000;
		$(me).on('worldchanged', function() {
			me.wsResubscribe();
		});
		$(me).on('mapchanged', function() {
			if (me.renderLayer)
				me.renderLayer.clearLayers();
			me.renderBoxes = {};
		});
		/* Report view changes (debounced) so rendering is prioritized for
		 * whatever the viewer is currently looking at */
		var viewtimer = null;
		me.map.on('moveend zoomend', function() {
			if (viewtimer != null)
				clearTimeout(viewtimer);
			viewtimer = setTimeout(function() {
				viewtimer = null;
				me.reportCurrentView();
			}, 500);
		});

		function wsFailed() {
			me.missedupdates++;
			if(me.missedupdates > 2) {
				me.alertbox
					.text('Could not update map: lost connection to update server')
					.show();
				$(me).trigger('worldupdatefailed');
			}
			setTimeout(wsConnect, me.wsRetryDelay);
			me.wsRetryDelay = Math.min(me.wsRetryDelay * 2, 15000);
		}
		function wsConnect() {
			$.getJSON(me.formatUrl('wstoken', {}), function(tok) {
				var prot = (window.location.protocol == 'https:') ? 'wss://' : 'ws://';
				var ws = new WebSocket(prot + window.location.hostname + ':' + me.options.websocketport + '/');
				me.websocket = ws;
				ws.onopen = function() {
					me.wsRetryDelay = 1000;
					me.missedupdates = 0;
					me.alertbox.hide();
					me.wsSendSubscribe(tok.token);
					me.reportCurrentView();
				};
				ws.onmessage = function(evt) {
					var upd = null;
					try {
						upd = JSON.parse(evt.data);
					}
					catch (e) {
						return;
					}
					if (upd.action == 'rendering') {
						me.updateRenderFeedback(upd);
					}
					else {
						me.processUpdate(upd);
					}
				};
				ws.onclose = function() {
					if (me.websocket == ws)
						me.websocket = null;
					wsFailed();
				};
				ws.onerror = function() { /* close event follows */ };
			}, function() {
				wsFailed();
			});
		}
		wsConnect();
	},
	wsSendSubscribe: function(token) {
		var me = this;
		if (!me.websocket || (me.websocket.readyState != 1) || !me.world)
			return;
		me.websocket.send(JSON.stringify({ action: 'subscribe', world: me.world.name, token: token, since: me.lasttimestamp }));
	},
	wsResubscribe: function() {
		var me = this;
		if (!me.websocket || (me.websocket.readyState != 1))
			return; /* subscription will happen on (re)open */
		$.getJSON(me.formatUrl('wstoken', {}), function(tok) {
			me.wsSendSubscribe(tok.token);
			me.reportCurrentView();
		});
	},
	/* Report the current view (world-space rect) to the server, so tile rendering
	 * is prioritized for the area the viewer is actually looking at */
	reportCurrentView: function() {
		var me = this;
		if (!me.websocket || (me.websocket.readyState != 1) || !me.world || !me.maptype)
			return;
		var b = me.map.getBounds();
		if (!b)
			return;
		var proj = me.maptype.getProjection();
		var sw = proj.fromLatLngToLocation(b.getSouthWest(), 64);
		var ne = proj.fromLatLngToLocation(b.getNorthEast(), 64);
		if (!sw || !ne)
			return;
		me.websocket.send(JSON.stringify({
			action: 'view',
			world: me.world.name,
			minx: Math.min(sw.x, ne.x),
			maxx: Math.max(sw.x, ne.x),
			minz: Math.min(sw.z, ne.z),
			maxz: Math.max(sw.z, ne.z),
			zoomout: me.currentZoomOutLevel()
		}));
	},
	/* Vertical zoom bar above the zoom buttons: shows the current zoom level (top = zoomed
	 * in, matching the + button), one tick per level (small tick = the half step); click or
	 * drag to zoom. */
	createZoomBar: function() {
		var ZoomBar = L.Control.extend({
			options: { position: 'bottomright' },
			onAdd: function(map) {
				var c = L.DomUtil.create('div', 'leaflet-bar dynmap-zoombar');
				c.title = 'Zoom level';
				var track = this._track = L.DomUtil.create('div', 'dynmap-zoombar-track', c);
				this._ticks = L.DomUtil.create('div', 'dynmap-zoombar-ticks', track);
				this._fill = L.DomUtil.create('div', 'dynmap-zoombar-fill', track);
				this._thumb = L.DomUtil.create('div', 'dynmap-zoombar-thumb', track);
				this._map = map;
				L.DomEvent.disableClickPropagation(c);
				L.DomEvent.disableScrollPropagation(c);
				L.DomEvent.on(track, 'mousedown touchstart', this._onDown, this);
				map.on('zoom zoomend zoomlevelschange layeradd', this._update, this);
				this._update();
				return c;
			},
			onRemove: function(map) {
				map.off('zoom zoomend zoomlevelschange layeradd', this._update, this);
				this._endDrag();
			},
			_levels: function() {
				var min = this._map.getMinZoom(), max = this._map.getMaxZoom(), l = [];
				/* No map type yet (page start): Leaflet reports max zoom Infinity */
				if (!isFinite(min) || !isFinite(max) || (max - min > 64))
					return l;
				for (var z = min; z <= max; z++) {
					l.push(z);
					if ((z == min) && (max > min)) l.push(min + 0.5);
				}
				return l;
			},
			_frac: function(z) {
				var min = this._map.getMinZoom(), max = this._map.getMaxZoom();
				if (!isFinite(min) || !isFinite(max) || !isFinite(z))
					return 0;
				return (max > min) ? Math.max(0, Math.min(1, (z - min) / (max - min))) : 0;
			},
			_update: function() {
				var map = this._map;
				var key = map.getMinZoom() + '/' + map.getMaxZoom();
				if (this._tickKey !== key) {    /* (re)build ticks */
					this._tickKey = key;
					this._ticks.innerHTML = '';
					var me = this;
					$.each(this._levels(), function(i, z) {
						var t = L.DomUtil.create('div', 'dynmap-zoombar-tick' + ((z % 1) ? ' dynmap-zoombar-tick-half' : ''), me._ticks);
						t.style.bottom = (me._frac(z) * 100) + '%';
					});
				}
				var f = this._frac(this._dragZoom !== undefined ? this._dragZoom : map.getZoom());
				this._thumb.style.bottom = (f * 100) + '%';
				this._fill.style.height = (f * 100) + '%';
			},
			_zoomAt: function(e) {
				var p = (e.touches && e.touches.length) ? e.touches[0] : e;
				var r = this._track.getBoundingClientRect();
				var f = 1 - Math.max(0, Math.min(1, (p.clientY - r.top) / r.height));
				var min = this._map.getMinZoom(), max = this._map.getMaxZoom();
				var z = min + f * (max - min), best = min;
				$.each(this._levels(), function(i, l) {
					if (Math.abs(l - z) < Math.abs(best - z)) best = l;
				});
				return best;
			},
			_onDown: function(e) {
				L.DomEvent.preventDefault(e);
				this._dragZoom = this._zoomAt(e);
				L.DomUtil.addClass(this._track, 'dragging');
				L.DomEvent.on(document, 'mousemove touchmove', this._onMove, this);
				L.DomEvent.on(document, 'mouseup touchend touchcancel', this._onUp, this);
				this._update();
			},
			_onMove: function(e) {
				L.DomEvent.preventDefault(e);
				this._dragZoom = this._zoomAt(e);
				this._update();
			},
			_onUp: function() {
				var z = this._dragZoom;
				this._endDrag();
				if ((z !== undefined) && (z !== this._map.getZoom())) {
					this._map._exactZoom = true;
					try { this._map.setZoom(z); } finally { this._map._exactZoom = false; }
				}
				this._update();
			},
			_endDrag: function() {
				this._dragZoom = undefined;
				L.DomUtil.removeClass(this._track, 'dragging');
				L.DomEvent.off(document, 'mousemove touchmove', this._onMove, this);
				L.DomEvent.off(document, 'mouseup touchend touchcancel', this._onUp, this);
			}
		});
		return new ZoomBar();
	},
	/* Zoom-out level of the tiles currently shown (0 = full detail) - same as the
	 * tile layer's getTileInfo */
	currentZoomOutLevel: function() {
		var me = this;
		if (!me.maptype || !me.maptype.options)
			return 0;
		var o = me.maptype.options;
		var izoom = (o.maxZoom || 0) - Math.round(me.map.getZoom());
		return Math.max(0, izoom - (o.mapzoomin || 0));
	},
	/* Live render feedback: highlight the tiles currently being rendered */
	/* Live render feedback, like a tile renderer's bucket preview: the server reports
	 * the storage tiles it starts / finishes rendering (by tile URI). Each is drawn as a
	 * pulsing box exactly on the tile grid - a whole tile, or the part of a zoomed-out
	 * tile that a detailed tile covers. When a tile is done, its image is reloaded
	 * right away, so the box is replaced by the rendered picture. */
	updateRenderFeedback: function(upd) {
		var me = this;
		if (!me.renderLayer || !me.world || (upd.world != me.world.name))
			return;
		me.renderBoxes = me.renderBoxes || {};
		if (upd.reset) {
			me.renderLayer.clearLayers();
			me.renderBoxes = {};
		}
		$.each(upd.end || [], function(i, uri) {
			var box = me.renderBoxes[uri];
			if (box) {
				delete me.renderBoxes[uri];
				me.fadeOutRenderBox(box);
			}
			if (me.maptype && me.maptype.updateNamedTile)
				me.maptype.updateNamedTile(uri, new Date().getTime());
		});
		$.each(upd.start || [], function(i, uri) {
			if (me.renderBoxes[uri])
				return;
			var bounds = me.tileUriBounds(uri);
			if (!bounds)
				return;
			me.renderBoxes[uri] = L.rectangle(bounds, {
				color: '#f97316',
				weight: 1.5,
				fillColor: '#f97316',
				fillOpacity: 0.22,
				interactive: false,
				className: 'dynmap-render-tile'
			}).addTo(me.renderLayer);
		});
	},
	/* Finished tiles fade out instead of vanishing: most renders take only ~20ms, and
	 * boxes popping in and out that fast just flicker. Trade-off: during a burst, more
	 * boxes are visible than tiles actually being rendered. */
	fadeOutRenderBox: function(box) {
		var me = this;
		var el = box.getElement ? box.getElement() : box._path;
		if (!el) {
			me.renderLayer.removeLayer(box);
			return;
		}
		L.DomUtil.addClass(el, 'dynmap-render-tile-done');
		setTimeout(function() {
			if (me.renderLayer)
				me.renderLayer.removeLayer(box);
		}, 900);
	},
	/* Map bounds of a storage tile URI ('prefix/sx_sy/[zz_]x_y.png') of the current map,
	 * or null if it belongs to another map. A zoom-z tile (x, y) covers base tiles
	 * x..x+2^z-1 and, in Leaflet's (flipped) y, -y..-y+2^z-1. */
	tileUriBounds: function(uri) {
		var me = this;
		if (!me.maptype || !me.maptype.options)
			return null;
		var m = /^(.+)\/-?\d+_-?\d+\/(?:(z+)_)?(-?\d+)_(-?\d+)\.\w+$/.exec(uri);
		if (!m)
			return null;
		var prefix = m[1].replace(/_day$/, '');
		if (prefix != me.maptype.options.prefix)
			return null;
		var span = 1 << (m[2] ? m[2].length : 0);
		var x = parseInt(m[3], 10), y = -parseInt(m[4], 10);
		var o = me.maptype.options;
		var ts = me.maptype.getTileSize().x;
		var z0 = (o.maxZoom || 0) - (o.mapzoomin || 0);    /* Leaflet zoom showing base tiles 1:1 */
		var crs = me.map.options.crs;
		var nw = crs.pointToLatLng(L.point(x * ts, y * ts), z0);
		var se = crs.pointToLatLng(L.point((x + span) * ts, (y + span) * ts), z0);
		return L.latLngBounds(nw, se);
	},
	loadSetting: function(key, def) {
		try {
			var v = window.localStorage.getItem('dynmap.' + key);
			if (v === null)
				return def;
			return v === 'true';
		}
		catch (e) {
			return def;
		}
	},
	saveSetting: function(key, val) {
		try {
			window.localStorage.setItem('dynmap.' + key, val ? 'true' : 'false');
		}
		catch (e) { }
	},
	setSidebarCollapsed: function(collapsed) {
		var me = this;
		$(me.options.container).toggleClass('sidebar-collapsed', collapsed);
		me.saveSetting('sidebarCollapsed', collapsed);
		// The map area changed size - let Leaflet re-measure after the transition
		setTimeout(function() { me.map.invalidateSize(); }, 220);
	},
	setShowTileStatus: function(show) {
		var me = this;
		me.showTileStatus = show;
		me.saveSetting('showTileStatus', show);
		if (me.maptype && me.maptype.showTileStatus)
			me.maptype.showTileStatus(show);
		if (me.renderLayer) {
			if (show)
				me.renderLayer.addTo(me.map);
			else
				me.map.removeLayer(me.renderLayer);
		}
	},
	getTileUrl: function(tileName) {
		var me = this;
		var tile = me.registeredTiles[tileName];

		if(tile == null) {
			var url = me.options.url.tiles;
			tile = this.registeredTiles[tileName] = url + escape(me.world.name + '/' + tileName);
		}
		return tile;
	},
	addPlayer: function(update) {
		var me = this;
		var player = me.players[update.account] = {
				name: update.name,
				location: new Location(me.worlds[update.world], parseFloat(update.x), parseFloat(update.y), parseFloat(update.z)),
				health: update.health,
				armor: update.armor,
				account: update.account,
				sort: update.sort
		};

		$(me).trigger('playeradded', [ player ]);

		// Create the player-menu-item.
		var playerIconContainer;
		var menuitem = player.menuitem = $('<li/>')
			.addClass('player')
			.append(playerIconContainer = $('<span/>')
				.addClass('playerIcon')
				.append($('<img/>').attr({ src: 'images/player_face.png' }))
				.attr({ title: 'Follow player' })
				.click(function() {
					var follow = player !== me.followingPlayer;
					me.followPlayer(follow ? player : null);
				})
			)
			.append(player.menuname = $('<a/>')
				.attr({
					href: '#',
					title: 'Center on player'
				})
				.append(player.name)
			)
			.click(function(e) {
				if (me.followingPlayer !== player) {
					me.followPlayer(null);
				}
				me.panToLocation(player.location);
			});
		player.menuname.data('sort', player.sort);
		// Inject into playerlist alphabetically
		var firstNodeAfter = me.playerlist.children().filter(function() {
		    var itm = $('a', this);
			var sort = itm.data('sort');
		    if (sort > player.sort) return true;
		    if (sort < player.sort) return false;
			return (itm.text().toLowerCase() > player.menuname.text().toLowerCase());
		}).eq(0);
		if (firstNodeAfter.length > 0) {
			firstNodeAfter.before(menuitem);
		} else {
			menuitem.appendTo(me.playerlist);
		}
		if (me.options.showplayerfacesinmenu) {
			getMinecraftHead(player.account, 16, function(head) {
				$('img', playerIconContainer).remove();
				$(head).appendTo(playerIconContainer);
			});
		}
	},
	updatePlayer: function(player, update) {
		var me = this;
		var location = player.location = new Location(me.worlds[update.world], parseFloat(update.x), parseFloat(update.y), parseFloat(update.z));
		player.health = update.health;
		player.armor = update.armor;
		player.name = update.name;

		$(me).trigger('playerupdated', [ player ]);

		if (player.menuname && (player.menuname.html() != player.name)) {
		    player.menuname.html(player.name);
		}
		
		// Update menuitem.
		if(me.options.grayplayerswhenhidden)
			player.menuitem.toggleClass('otherworld', me.world !== location.world);

		if (player === me.followingPlayer) {
			// Follow the updated player.
			me.panToLocation(player.location);
		}
	},
	removePlayer: function(player) {
		var me = this;

		delete me.players[player.account];

		$(me).trigger('playerremoved', [ player ]);

		// Remove menu item.
		player.menuitem.remove();
	},
	followPlayer: function(player) {
		var me = this;
		$('.following', me.playerlist).removeClass('following');

		if(player) {
			if(!player.location.world)
				return;
			$(player.menuitem).addClass('following');
			me.panToLocation(player.location, function() {
				if(me.options.followmap && me.world) {
					var pmap = me.world.maps[me.options.followmap];
					if(pmap)
						me.selectMapAndPan(pmap);
				}
				if(me.options.followzoom)
					me.map.setZoom(me.options.followzoom);
			});
		}
		me.followingPlayer = player;
	},
	updateBackground: function() {
		var me = this;
		var col = "#000000";
		if(me.serverday) {
			if(me.maptype.options.backgroundday)
				col = me.maptype.options.backgroundday;
			else if(me.maptype.options.background)
				col = me.maptype.options.background;
		}
		else {
			if(me.maptype.options.backgroundnight)
				col = me.maptype.options.backgroundnight;
			else if(me.maptype.options.background)
				col = me.maptype.options.background;
		}
		$('.map').css('background', col);
		$('.leaflet-tile').css('background', col);
	},
	getParameterByName: function(name) {
		name = name.replace(/[\[]/,"\\\[").replace(/[\]]/,"\\\]");
		var regexS = "[\\?&]"+name+"=([^&#]*)";
		var regex = new RegExp( regexS );
		var results = regex.exec( window.location.href );
		if( results == null )
			return "";
		else
			return decodeURIComponent(results[1].replace(/\+/g, " "));
	},
	getIntParameterByName: function(name) {
		var v = this.getParameterByName(name);
		if(v != "") {
			v = parseInt(v, 10);
			if(v != NaN) {
				return v;
				}
		}
		return null;
	},
	getBoolParameterByName: function(name) {
		var v = this.getParameterByName(name);
		if(v != "") {
			if(v == "true")
				return true;
			else if(v == "false")
				return false;
		}
		return null;
	},

	layersetlist: [],

	addToLayerSelector: function(layer, name, priority) {
		var me = this;

		if(me.options.showlayercontrol != "false" && (!me.layercontrol)) {
			me.layercontrol = new DynmapLayerControl();
			if(me.options.showlayercontrol == "pinned")
				me.layercontrol.options.collapsed = false;
			map.addControl(me.layercontrol);
		}

		var i;
		for(i = 0; i < me.layersetlist.length; i++) {
			if(me.layersetlist[i].layer === layer) {
				me.layersetlist[i].priority = priority;
				me.layersetlist[i].name = name;
				break;
			}
		}
		if(i >= me.layersetlist.length) {
			me.layersetlist[i] = { layer: layer, priority: priority, name: name };
		}
		me.layersetlist.sort(function(a, b) {
			if(a.priority != b.priority)
				return a.priority - b.priority;
			else
				return ((a.name < b.name) ? -1 : ((a.name > b.name) ? 1 : 0));
		});
		if(me.options.showlayercontrol != "false") {
			for(i = 0; i < me.layersetlist.length; i++) {
				me.layercontrol.removeLayer(me.layersetlist[i].layer);
			}
			for(i = 0; i < me.layersetlist.length; i++) {
				me.layercontrol.addOverlay(me.layersetlist[i].layer, me.layersetlist[i].name, i);
			}
		}
	},
	removeFromLayerSelector: function(layer) {
		var me = this;
		var i;
		for(i = 0; i < me.layersetlist.length; i++) {
			if(me.layersetlist[i].layer === layer) {
				me.layersetlist.splice(i, 1);
				if(me.options.showlayercontrol != "false")
					me.layercontrol.removeLayer(layer);
				break;
			}
		}
	},
	getLink: function() {
		var me = this;
		var url = window.location.pathname;
		var center = me.maptype.getProjection().fromLatLngToLocation(me.map.getCenter(), 64);
		if(me.options['round-coordinates'])
			url = url + "?worldname=" + me.world.name + "&mapname=" + me.maptype.options.name + "&zoom=" + me.map.getZoom() + "&x=" + center.x + "&y=" +
				center.y + "&z=" + center.z;
		else
			url = url + "?worldname=" + me.world.name + "&mapname=" + me.maptype.options.name + "&zoom=" + me.map.getZoom() + "&x=" +
				Math.round(center.x) + "&y=" + Math.round(center.y) + "&z=" + Math.round(center.z);
		return url;
	},
	initLogin: function() {
		var me = this;
		if(!me.options['login-enabled'])
			return;

		var login = L.Control.extend({
			onAdd: function(map) {
				this._container = L.DomUtil.create('div', 'logincontainer');
				this._map = map;
				this._update();
				return this._container;
			},
			getPosition: function() {
				return 'bottomright';
			},
			getContainer: function() {
				return this._container;
			},
			_update: function() {
				if (!this._map) return;
				var c = this._container;
				var cls = 'loginbutton';
				if (me.options.loggedin) {
					c = $('<button/>').addClass(cls).click(function(event) {
						$.ajax({
							type: 'POST',
		        				contentType: "application/json; charset=utf-8",
								url: config.url.login,
								success: function(response) {
									window.location = "index.html";
								}
						});
					}).text('Logout').appendTo(c)[0];
				}
				else {
					c = $('<button/>').addClass(cls).click(function(event) {
						me.saveURL();
						window.location = "login.html";
					}).text('Login').appendTo(c)[0];
				}
			}
		});
		var l = new login();
		me.map.addControl(l);
	},
	saveURL : function() {
		if(window.location.href.indexOf('?') > 0) {
			document.cookie="dynmapurl=" + escape(window.location);
		}
	},
	checkForSavedURL : function() {
		var i,x,y,ourcookies=document.cookie.split(";");
		for (i=0;i<ourcookies.length;i++) {
  			x=ourcookies[i].substr(0,ourcookies[i].indexOf("="));
  			y=ourcookies[i].substr(ourcookies[i].indexOf("=")+1);
			x=x.replace(/^\s+|\s+$/g,"");
  			if (x == "dynmapurl") {
  				var v = unescape(y);
  				document.cookie='dynmapurl=; expires=Thu, 01-Jan-70 00:00:01 GMT;';
  				if((v.indexOf('?') >= 0) && (v != window.location)) {
					window.location = v;
					return true;
				}
			}
		}
		return false;
    }
};
