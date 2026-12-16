package org.dynmap;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

import org.dynmap.utils.TileFlags;

public class MapTypeState {
    public static final long DEF_INV_PERIOD = 30;
    public static final long NANOS_PER_SECOND = 1000000000L;
    public MapType type;
    private Object invTileLock = new Object();
    private TileFlags pendingInvTiles = new TileFlags();
    private TileFlags pendingInvTilesAlt = new TileFlags();
    private TileFlags invTiles = new TileFlags();
    private TileFlags.Iterator invTilesIter = invTiles.getIterator();
    private long nextInvTS;
    private long invTSPeriod;
    private ArrayList<TileFlags> zoomOutInvAccum = new ArrayList<TileFlags>();
    private ArrayList<TileFlags> zoomOutInv = new ArrayList<TileFlags>();
    private TileFlags.Iterator zoomOutInvIter = null;
    private int zoomOutInvIterLevel = -1;
    private final int zoomOutLevels;
    /* Per zoom-out level (index = level-1): zoomed-out tiles whose area had a chunk change
     * since they were last rendered directly (on-demand overview rendering) */
    private final ArrayList<TileFlags> overviewStale = new ArrayList<TileFlags>();
    public final int tileSize;
    
    public MapTypeState(DynmapWorld world, MapType mt) {
        type = mt;
        invTSPeriod = DEF_INV_PERIOD * NANOS_PER_SECOND;
        nextInvTS = System.nanoTime() + invTSPeriod;
        zoomOutLevels = world.getExtraZoomOutLevels() + mt.getMapZoomOutLevels();
        for (int i = 0; i < zoomOutLevels; i++) {
            zoomOutInv.add(null);
            zoomOutInvAccum.add(null);
            overviewStale.add(new TileFlags());
        }
        tileSize = mt.getTileSize();
    }
    public void setInvalidatePeriod(long inv_per_in_secs) {
        invTSPeriod = inv_per_in_secs * NANOS_PER_SECOND;
    }

    public boolean invalidateTile(int tx, int ty) {
        boolean done;
        synchronized(invTileLock) {
            done = !pendingInvTiles.setFlag(tx, ty, true);
            markOverviewsStale(tx, ty);
        }
        return done;
    }

    /* Zoom-out tile at 'level' containing base tile (tx, ty): x rounds down, y rounds up
     * (zoomed-out tile (x, y) covers base tiles x..x+2^level-1, y-2^level+1..y) */
    public static int overviewX(int tx, int level) {
        return Math.floorDiv(tx, 1 << level) << level;
    }
    public static int overviewY(int ty, int level) {
        return -(Math.floorDiv(-ty, 1 << level) << level);
    }

    private void markOverviewsStale(int tx, int ty) {
        for (int lvl = 1; lvl <= zoomOutLevels; lvl++) {
            overviewStale.get(lvl - 1).setFlag(overviewX(tx, lvl), overviewY(ty, lvl), true);
        }
    }

    public boolean isOverviewStale(int x, int y, int level) {
        if ((level < 1) || (level > zoomOutLevels))
            return false;
        synchronized(invTileLock) {
            return overviewStale.get(level - 1).getFlag(x, y);
        }
    }

    public void validateOverviewTile(int x, int y, int level) {
        if ((level < 1) || (level > zoomOutLevels))
            return;
        synchronized(invTileLock) {
            overviewStale.get(level - 1).setFlag(x, y, false);
        }
    }

    public int getZoomOutLevels() {
        return zoomOutLevels;
    }

    public int invalidateTiles(List<TileFlags.TileCoord> coords) {
        int cnt = 0;
        synchronized(invTileLock) {
            for(TileFlags.TileCoord c : coords) {
                if(!pendingInvTiles.setFlag(c.x, c.y, true)) {
                    cnt++;
                }
                markOverviewsStale(c.x, c.y);
            }
        }
        return cnt;
    }

    public void tickMapTypeState(long now_nano) {
        if(nextInvTS < now_nano) {
            synchronized(invTileLock) {
                TileFlags tmp = pendingInvTilesAlt;
                pendingInvTilesAlt = pendingInvTiles;
                pendingInvTiles = tmp;
                invTiles.union(tmp);
                tmp.clear();
                nextInvTS = now_nano + invTSPeriod;
            }
        }
    }
    
    public boolean getNextInvalidTileCoord(TileFlags.TileCoord coord) {
        boolean match;
        synchronized(invTileLock) {
            match = invTilesIter.next(coord);
        }
        return match;
    }
    
    public void validateTile(int tx, int ty) {
        synchronized(invTileLock) {
            invTiles.setFlag(tx, ty,  false);
            pendingInvTiles.setFlag(tx, ty, false);
            pendingInvTilesAlt.setFlag(tx, ty, false);
        }
    }
    
    public boolean isInvalidTile(int tx, int ty) {
        synchronized(invTileLock) {
            return invTiles.getFlag(tx, ty);
        }
    }

    /* True if the tile was invalidated (chunk changed) and not re-rendered since - including
     * invalidations still waiting out the tile update delay. Used by on-demand rendering:
     * a requested stale tile is re-rendered right away. */
    public boolean isTileStale(int tx, int ty) {
        synchronized(invTileLock) {
            return invTiles.getFlag(tx, ty) || pendingInvTiles.getFlag(tx, ty) || pendingInvTilesAlt.getFlag(tx, ty);
        }
    }

    private static final int MAX_RECT_SCAN = 4096;

    /* Take (and validate) up to max invalid tiles that lie inside any of the given rects
     * ([minTx,maxTx,minTy,maxTy], tile ordinals). Small rects are scanned directly; for
     * large ones (zoomed-out viewers) the invalid set is walked instead. */
    public int takeInvalidTilesInRects(List<int[]> rects, int max, List<TileFlags.TileCoord> out) {
        int cnt = 0;
        synchronized(invTileLock) {
            int invcnt = invTiles.countFlags();
            if (invcnt == 0)
                return 0;
            for (int[] r : rects) {
                if (cnt >= max)
                    break;
                long area = (long)(r[1] - r[0] + 1) * (long)(r[3] - r[2] + 1);
                if ((area <= MAX_RECT_SCAN) && (area <= invcnt)) {
                    for (int tx = r[0]; (tx <= r[1]) && (cnt < max); tx++) {
                        for (int ty = r[2]; (ty <= r[3]) && (cnt < max); ty++) {
                            if (invTiles.getFlag(tx, ty)) {
                                invTiles.setFlag(tx, ty, false);
                                out.add(new TileFlags.TileCoord(tx, ty));
                                cnt++;
                            }
                        }
                    }
                }
                else {
                    TileFlags.Iterator it = invTiles.getIterator();
                    TileFlags.TileCoord c = new TileFlags.TileCoord();
                    for (int i = 0; (i < invcnt) && (cnt < max) && it.next(c); i++) {
                        if ((c.x >= r[0]) && (c.x <= r[1]) && (c.y >= r[2]) && (c.y <= r[3]) && invTiles.getFlag(c.x, c.y)) {
                            invTiles.setFlag(c.x, c.y, false);
                            out.add(new TileFlags.TileCoord(c.x, c.y));
                            cnt++;
                        }
                    }
                }
            }
        }
        return cnt;
    }
    
    public List<String> save() {
        synchronized(invTileLock) {
            invTiles.union(pendingInvTiles);
            invTiles.union(pendingInvTilesAlt);
            pendingInvTiles.clear();
            pendingInvTilesAlt.clear();
            return invTiles.save();
        }
    }
    public void restore(List<String> saved) {
        synchronized(invTileLock) {
            TileFlags tf = new TileFlags();
            tf.load(saved);
            invTiles.union(tf);
            /* Overview staleness is not persisted: derive it from the stale base tiles */
            int cnt = tf.countFlags();
            TileFlags.Iterator it = tf.getIterator();
            TileFlags.TileCoord c = new TileFlags.TileCoord();
            for (int i = 0; (i < cnt) && it.next(c); i++) {
                markOverviewsStale(c.x, c.y);
            }
        }
    }
    
    public List<List<String>> saveZoomOut() {
        ArrayList<List<String>> rslt = new ArrayList<List<String>>();
        synchronized(invTileLock) {
            boolean empty = true;
            for (TileFlags tf : zoomOutInv) {
                List<String> val;
                if (tf == null) {
                    val = Collections.emptyList();
                }
                else {
                    val = tf.save();
                    if (val == null) {
                        val = Collections.emptyList();
                    }
                    else {
                        empty = false;
                    }
                }
                rslt.add(val);
            }
            for (TileFlags tf : zoomOutInvAccum) {
                List<String> val;
                if (tf == null) {
                    val = Collections.emptyList();
                }
                else {
                    val = tf.save();
                    if (val == null) {
                        val = Collections.emptyList();
                    }
                    else {
                        empty = false;
                    }
                }
                rslt.add(val);
            }
            if (empty) {
                rslt = null;
            }
        }
        return rslt;
    }

    public void restoreZoomOut(List<List<String>> dat) {
        synchronized(invTileLock) {
            int cnt = dat.size();
            int cntaccum = 0;
            if (cnt > zoomOutInv.size()) {
                if (cnt == (2*zoomOutInv.size())) {
                    cntaccum = cnt / 2;
                }
                cnt = zoomOutInv.size();
            }
            for (int i = 0; i < cnt; i++) {
                List<String> lst = dat.get(i);
                TileFlags tf = null;
                if ((lst != null) && (lst.size() > 0)) {
                    tf = new TileFlags();
                    tf.load(lst);
                }
                zoomOutInv.set(i, tf);
            }
            for (int i = 0; i < cntaccum; i++) {
                List<String> lst = dat.get(i + cnt);
                TileFlags tf = null;
                if ((lst != null) && (lst.size() > 0)) {
                    tf = new TileFlags();
                    tf.load(lst);
                }
                zoomOutInvAccum.set(i, tf);
            }
        }
    }

    public int getInvCount() {
        synchronized(invTileLock) {
            return invTiles.countFlags();
        }
    }
    public void clear() {
        synchronized(invTileLock) {
            invTiles.clear();
        }
    }
    // Set to zoom out accum
    public void setZoomOutInv(int x, int y, int zoomlevel) {
        if (zoomlevel >= zoomOutLevels) {
            return;
        }
        synchronized(invTileLock) {
            TileFlags tf = zoomOutInvAccum.get(zoomlevel);
            if (tf == null) {
                tf = new TileFlags();
                zoomOutInvAccum.set(zoomlevel, tf);
            }
            if ((((x >> zoomlevel) << zoomlevel) != x) ||
                    (((y >> zoomlevel) << zoomlevel) != y)) {
                Log.info("setZoomOutInv(" + x + "," + y + "," + zoomlevel + ")");
            }
            tf.setFlag(x >> zoomlevel, y >> zoomlevel, true);
        }
    }
    // Clear flag in active zoom out flags
    public boolean clearZoomOutInv(int x, int y, int zoomlevel) {
        if (zoomlevel >= zoomOutLevels) {
            return false;
        }
        synchronized(invTileLock) {
            TileFlags tf = zoomOutInv.get(zoomlevel);
            if (tf == null) {
                return false;
            }
            return tf.setFlag(x >> zoomlevel, y >> zoomlevel, false);
        }
    }
    public static class ZoomOutCoord extends TileFlags.TileCoord {
        public int zoomlevel;
    }
    // Start zoom out iteration (stash and reset accumulator)
    public void startZoomOutIter() {
        synchronized(invTileLock) {
            ArrayList<TileFlags> tmplist = zoomOutInv;
            zoomOutInv = zoomOutInvAccum;
            for (int i = 0; i < tmplist.size(); i++) {
                tmplist.set(i, null);
            }
            zoomOutInvAccum = tmplist;
            zoomOutInvIter = null;
            zoomOutInvIterLevel = 0;
        }
    }
    public boolean nextZoomOutInv(ZoomOutCoord coord) {
        synchronized(invTileLock) {
            // Try existing iterator
            if (zoomOutInvIter != null) {
                if (zoomOutInvIter.hasNext()) {
                    zoomOutInvIter.next(coord);
                    coord.zoomlevel = zoomOutInvIterLevel;
                    coord.x = coord.x << zoomOutInvIterLevel;
                    coord.y = coord.y << zoomOutInvIterLevel;
                    return true;
                }
                zoomOutInvIter = null;
            }
            for (; zoomOutInvIterLevel < zoomOutInv.size(); zoomOutInvIterLevel++) {
                TileFlags tf = zoomOutInv.get(zoomOutInvIterLevel);
                if (tf != null) {
                    zoomOutInvIter = tf.getIterator();
                    if (zoomOutInvIter.hasNext()) {
                        zoomOutInvIter.next(coord);
                        coord.zoomlevel = zoomOutInvIterLevel;
                        coord.x = coord.x << zoomOutInvIterLevel;
                        coord.y = coord.y << zoomOutInvIterLevel;
                        return true;
                    }
                    else {
                        zoomOutInvIter = null;
                    }
                }
            }
        }
        return false;
    }
}
