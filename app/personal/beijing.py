"""Read-only public time samples. The service never changes the Windows clock."""
from datetime import datetime
from http.client import HTTPSConnection
from time import monotonic, time
import threading
import json

from .dates import ZONE


ENDPOINTS = (
    ('time.now','/developer/api/time?timezone=Asia%2FShanghai'),
    ('worldtime.timezone.io','/api/timezone/Asia/Shanghai'),
)


def sample(host, path):
    conn = HTTPSConnection(host, timeout=4)
    try:
        conn.connect()
        start = monotonic()
        conn.request('GET',path,headers={'Accept':'application/json','Cache-Control':'no-cache'})
        res = conn.getresponse()
        if res.status!=200 or int(res.getheader('Age','0'))>1:
            raise ValueError('stale sample')
        data = json.loads(res.read(4096))
        end = monotonic()
        remote = datetime.fromisoformat(data['datetime'])
        if (data['timezone']!='Asia/Shanghai' or remote.utcoffset()!=ZONE.utcoffset(None)
                or not 2025<=remote.year<=2100 or abs(remote.timestamp()-data['unixtime'])>1
                or end-start>3 or abs(remote.timestamp()-time())>86400):
            raise ValueError('invalid sample')
        return remote.timestamp()+(end-start)/2,end
    finally:
        conn.close()


class BeijingClock:
    """One cached sample for all devices. Failed requests never block the desk poll."""
    def __init__(self):
        self.lock = threading.Lock()
        self.last = None
        self.next = 0
        self.running = False

    def refresh(self):
        try:
            for host,path in ENDPOINTS:
                try:
                    epoch,at = sample(host,path)
                except Exception:
                    continue
                with self.lock:
                    self.last = epoch,at,host
                    self.next = at+600
                return
            with self.lock:
                self.next = monotonic()+60
        finally:
            with self.lock:
                self.running = False

    def read(self, args=None):
        with self.lock:
            tick = monotonic()
            if not self.running and tick>=self.next:
                self.running = True
                threading.Thread(target=self.refresh,daemon=True).start()
            if self.last and tick-self.last[1]<1800:
                epoch,at,host = self.last
                return dict(ms=round((epoch+tick-at)*1000),source=host,
                    synced=datetime.fromtimestamp(epoch,ZONE).strftime('%H:%M:%S'),
                    stale=tick-at>660,pending=self.running)
            return dict(ms=round(time()*1000),source='',synced='',stale=True,pending=self.running)
