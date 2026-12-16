package org.dynmap;

import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedList;
import java.util.List;
import java.util.Set;

public class AsynchronousQueue<T> {
    private Object lock = new Object();
    private Thread thread;
    /* Two lanes (both guarded by 'lock'): 'urgent' (e.g. tiles a web viewer is waiting
     * for) always goes before the FIFO 'queue' (background work). Within the urgent lane
     * the item with the lowest Prioritizer value is taken first (ties: oldest first). */
    private LinkedList<T> queue = new LinkedList<T>();
    private ArrayList<T> urgent = new ArrayList<T>();
    private Set<T> set = new HashSet<T>();
    private Prioritizer<T> prioritizer;

    public interface Prioritizer<T> {
        /* Lower = sooner. Evaluated at dequeue time, so it can follow moving viewers. */
        double priority(T t);
    }

    public void setPrioritizer(Prioritizer<T> p) {
        synchronized (lock) {
            prioritizer = p;
        }
    }
    private Handler<T> handler;
    private int dequeueTime;
    private int accelDequeueTime;
    public int accelDequeueThresh;
    private int pendingcnt;
    private int pendinglimit;
    private boolean normalprio;
    
    public AsynchronousQueue(Handler<T> handler, int dequeueTime, int accelDequeueThresh, int accelDequeueTime, int pendinglimit, boolean normalprio) {
        this.handler = handler;
        this.dequeueTime = dequeueTime;
        this.accelDequeueTime = accelDequeueTime;
        this.accelDequeueThresh = accelDequeueThresh;
        if(pendinglimit < 1) pendinglimit = 1;
        this.pendinglimit = pendinglimit;
        this.normalprio = normalprio;
    }

    public boolean push(T t) {
        synchronized (lock) {
            if (!set.add(t)) {
                return false;
            }
            queue.add(t);
            lock.notifyAll();
        }
        return true;
    }

    /* Push to the urgent lane; an item already waiting in the background lane is promoted */
    public boolean pushUrgent(T t) {
        synchronized (lock) {
            if (!set.add(t)) {
                if (!queue.remove(t))
                    return false;    /* already urgent */
            }
            urgent.add(t);
            lock.notifyAll();
        }
        return true;
    }

    private T pop() {
        try {
            synchronized (lock) {
                while (urgent.isEmpty() && queue.isEmpty()) {
                    lock.wait();
                }
                T t;
                if (!urgent.isEmpty()) {
                    int best = 0;
                    if ((prioritizer != null) && (urgent.size() > 1)) {
                        double bestp = Double.MAX_VALUE;
                        for (int i = 0; i < urgent.size(); i++) {
                            double p = prioritizer.priority(urgent.get(i));
                            if (p < bestp) {
                                bestp = p;
                                best = i;
                            }
                        }
                    }
                    t = urgent.remove(best);
                }
                else {
                    t = queue.removeFirst();
                }
                set.remove(t);
                return t;
            }
        } catch (InterruptedException ix) {
            return null;
        }
    }
    
    public boolean remove(T t) {
        synchronized (lock) {
            if (set.remove(t)) {
                if (!queue.remove(t))
                    urgent.remove(t);
            	return true;
            }
        }
        return false;
    }

    public int size() {
        return set.size();
    }

    public List<T> popAll() {
        List<T> s;
        synchronized(lock) {
            s = new ArrayList<T>(urgent);
            s.addAll(queue);
            urgent.clear();
            queue.clear();
            set.clear();
        }
        return s;
    }
    
    public void start() {
        synchronized (lock) {
            thread = new Thread(new Runnable() {
                @Override
                public void run() {
                    running();
                }
            });
            thread.setDaemon(true);
            thread.start();
            try {
                if(!normalprio)
                    thread.setPriority(Thread.MIN_PRIORITY);
            } catch (SecurityException e) {
                Log.info("Failed to set minimum priority for worker thread!");
            }
        }
    }

    public void stop() {
        synchronized (lock) {
            if (thread == null)
                return;
            Thread oldThread = thread;
            thread = null;

            Log.info("Stopping map renderer...");

            oldThread.interrupt();
            try {
                oldThread.join(1000);
            } catch (InterruptedException e) {
                Log.info("Waiting for map renderer to stop is interrupted");
            }
        }
    }

    private void running() {
        try {
            while (Thread.currentThread() == thread) {
            	synchronized(lock) {
            		while(pendingcnt >= pendinglimit) {
            			try {
            				lock.wait(accelDequeueTime);
            			} catch (InterruptedException ix) {
            				if(Thread.currentThread() != thread)
            					return;
            				throw ix;
            			}
            		}
            	}
                T t = pop();
                if (t != null) {
                	synchronized(lock) {
                		pendingcnt++;
                	}
                    handler.handle(t);
                }
                /* No fixed inter-dequeue sleep: the dequeue rate is governed by the
                 * pendingcnt gate above (bounded by 'tiles-rendered-at-once' in-flight
                 * jobs) and by the blocking take() while the queue is empty. A fixed
                 * sleep here (the old renderinterval/accelerateinterval pacing) starved
                 * the backlog: tiles that render in tens of milliseconds were trickled
                 * out one per interval, which made the map fill in at ~1 tile/second. */
            }

        } catch (Exception ex) {
            Log.severe("Exception on rendering-thread", ex);
        }
    }

    private boolean sleep(int time) {
        try {
            Thread.sleep(time);
        } catch (InterruptedException e) {
            return false;
        }
        return true;
    }
    
    public void done(T t) {
        synchronized (lock) {
        	if(pendingcnt > 0) pendingcnt--;
        	lock.notifyAll();
        }
    }
}
