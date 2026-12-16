package org.dynmap.storage;

import java.util.HashMap;
import java.util.zip.CRC32;

import org.dynmap.DynmapCore;
import org.dynmap.DynmapWorld;
import org.dynmap.Log;
import org.dynmap.MapType;
import org.dynmap.PlayerFaces;
import org.dynmap.utils.BufferInputStream;
import org.dynmap.utils.BufferOutputStream;

/**
 * Generic interface for map data storage (image tiles, and associated hash codes)
 */
public abstract class MapStorage {
    private static Object lock = new Object();
    private static HashMap<String, Integer> filelocks = new HashMap<String, Integer>();
    private static final Integer WRITELOCK = (-1);
    protected boolean isShutdown;

    protected long serverID;
    
    protected MapStorage() {
        this.serverID = 0;
        this.isShutdown = false;
    }
    
    public void shutdownStorage() {
    	this.isShutdown = true;
    }
    // Proper modulo - versus the bogus Java behavior of negative modulo for negative numerators
    protected static final int modulo(int x, int y) {
        return ((x % y) + y) % y;
    }

    /**
     * Initialize with core
     * @param core - core instance
     * @return true if success
     */
    public boolean init(DynmapCore core) {
        return true;
    }
    
    /**
     * Set server ID for map storage instance
     * @param serverID - server ID (default is zero)
     */
    public void setServerID(long serverID) {
        this.serverID = serverID;
    }
    
    /**
     * Get tile reference for given tile
     *
     * @param world - world
     * @param map - map
     * @param x - tile X coordinate
     * @param y - tile Y coordinate
     * @param zoom - tile zoom level (0=base rendered tiles)
     * @param var - tile variant (standard, day, etc)
     * @return MapStorageTile for given coordinate (whether or not tile exists)
     */
    public abstract MapStorageTile getTile(DynmapWorld world, MapType map, int x, int y, int zoom, MapType.ImageVariant var);

    /**
     * Get tile reference for given tile, by world and URI
     *
     * @param world - world
     * @param uri - tile URI
     * @return MapStorageTile for given coordinate (whether or not tile exists)
     */
    public abstract MapStorageTile getTile(DynmapWorld world, String uri);

    /**
     * Enumerate existing map tiles, matching given constraints
     * @param world - specific world
     * @param map - specific map (if non-null)
     * @param cb - callback to receive matching tiles
     */
    public abstract void enumMapTiles(DynmapWorld world, MapType map, MapStorageTileEnumCB cb);

    /**
     * Enumerate existing map tiles, matching given constraints, with zoom at 0
     * @param world - specific world
     * @param map - specific map (if non-null)
     * @param cbBase - callback to receive matching tiles
     * @param cbEnd - callback to receive end-of-search event
     */
    public abstract void enumMapBaseTiles(DynmapWorld world, MapType map, MapStorageBaseTileEnumCB cbBase, MapStorageTileSearchEndCB cbEnd);

    /**
     * Purge existing map tiles, matching given constraints
     * @param world - specific world
     * @param map - specific map (if non-null)
     */
    public abstract void purgeMapTiles(DynmapWorld world, MapType map);

    /**
     * Set player face image
     * @param playername - player name
     * @param facetype - face type
     * @param encImage - encoded image (PNG)
     * @return true if successful
     */
    public abstract boolean setPlayerFaceImage(String playername, PlayerFaces.FaceType facetype, BufferOutputStream encImage);
    
    /**
     * Get player face image
     * @param playername - player name
     * @param facetype - face type
     * @return encoded image (PNG)
     */
    public abstract BufferInputStream getPlayerFaceImage(String playername, PlayerFaces.FaceType facetype);

    /**
     * Test if player face image available
     * @param playername - player name
     * @param facetype - face type
     * @return true if found, false if not
     */
    public abstract boolean hasPlayerFaceImage(String playername, PlayerFaces.FaceType facetype);

    /**
     * Set marker image
     * @param markerid - marker ID
     * @param encImage - encoded image (PNG)
     * @return true if successful
     */
    public abstract boolean setMarkerImage(String markerid, BufferOutputStream encImage);
    
    /**
     * Get marker image
     * @param markerid - marker ID
     * @return encoded image (PNG)
     */
    public abstract BufferInputStream getMarkerImage(String markerid);

    /**
     * Set marker file for world
     * @param world - world ID
     * @param content - JSON content for marker file
     * @return true if successful
     */
    public abstract boolean setMarkerFile(String world, String content);
    
    /**
     * Get marker file for world
     * @param world - world ID
     * @return JSON content for marker file
     */
    public abstract String getMarkerFile(String world);

    /**
     * Calculate hashcode for raw image buffer
     * @param buf - ARGB array
     * @param off - offset of start in array
     * @param len - length of image data
     * @return hashcode (greater than or equals to 0)
     */
    public static long calculateImageHashCode(int[] buf, int off, int len) {
        CRC32 crc32 = new CRC32();
        final int perCall = 256;
        int accum = 0;
        byte[] crcworkbuf = new byte[4 * perCall];
        for (int i = 0; i < len; i++) {
            int v = buf[i + off];
            crcworkbuf[accum++] = (byte)v;
            crcworkbuf[accum++] = (byte)(v>>8);
            crcworkbuf[accum++] = (byte)(v>>16);
            crcworkbuf[accum++] = (byte)(v>>24);
            if (accum == crcworkbuf.length) {
                crc32.update(crcworkbuf, 0, accum);
                accum = 0;
            }
        }
        if (accum > 0) {    // Remainder?
            crc32.update(crcworkbuf, 0, accum);
            accum = 0;
        }
        return crc32.getValue();
    }
    
    protected void releaseWriteLock(String baseFilename) {
        synchronized(lock) {
            Integer lockcnt = filelocks.get(baseFilename);    /* Get lock count */
            if(lockcnt == null)
                Log.severe("releaseWriteLock(" + baseFilename + ") on unlocked file");
            else if(lockcnt.equals(WRITELOCK)) {
                filelocks.remove(baseFilename);   /* Remove lock */
                lock.notifyAll();   /* Wake up folks waiting for locks */
            }
            else
                Log.severe("releaseWriteLock(" + baseFilename + ") on read-locked file");
        }
    }

    protected boolean getWriteLock(String baseFilename) {
        synchronized(lock) {
            boolean got_lock = false;
            while(!got_lock) {
                Integer lockcnt = filelocks.get(baseFilename);    /* Get lock count */
                if(lockcnt != null) {   /* If any locks, can't get write lock */
                    try {
                        lock.wait(); 
                    } catch (InterruptedException ix) {
                        Log.severe("getWriteLock(" + baseFilename + ") interrupted");
                        return false;
                    }
                }
                else {
                    filelocks.put(baseFilename, WRITELOCK);
                    got_lock = true;
                }
            }
        }
        return true;
    }
    
    protected boolean getReadLock(String baseFilename, long timeout) {
        synchronized(lock) {
            boolean got_lock = false;
            long starttime = 0;
            if(timeout > 0)
                starttime = System.currentTimeMillis();
            while(!got_lock) {
                Integer lockcnt = filelocks.get(baseFilename);    /* Get lock count */
                if(lockcnt == null) {
                    filelocks.put(baseFilename, Integer.valueOf(1));  /* First lock */
                    got_lock = true;
                }
                else if(!lockcnt.equals(WRITELOCK)) {   /* Other read locks */
                    filelocks.put(baseFilename, Integer.valueOf(lockcnt+1));
                    got_lock = true;
                }
                else {  /* Write lock in place */
                    try {
                        if(timeout < 0) {
                            lock.wait();
                        }
                        else {
                            long now = System.currentTimeMillis();
                            long elapsed = now-starttime; 
                            if(elapsed > timeout) {   /* Give up on timeout */
                                return false;
                            }
                            lock.wait(timeout-elapsed);
                        }
                    } catch (InterruptedException ix) {
                        Log.severe("getReadLock(" + baseFilename + ") interrupted");
                        return false;
                    }
                }
            }
        }
        return true;
    }

    protected void releaseReadLock(String baseFilename) {
        synchronized(lock) {
            Integer lockcnt = filelocks.get(baseFilename);    /* Get lock count */
            if(lockcnt == null)
                Log.severe("releaseReadLock(" + baseFilename + ") on unlocked file");
            else if(lockcnt.equals(WRITELOCK))
                Log.severe("releaseReadLock(" + baseFilename + ") on write-locked file");
            else if(lockcnt > 1) {
                filelocks.put(baseFilename, Integer.valueOf(lockcnt-1));
            }
            else {
                filelocks.remove(baseFilename);   /* Remove lock */
                lock.notifyAll();   /* Wake up folks waiting for locks */
            }
        }
    }
    public static class StorageShutdownException extends Exception {
		private static final long serialVersionUID = 8961471920726795043L;

		public StorageShutdownException() {}
    }

}
