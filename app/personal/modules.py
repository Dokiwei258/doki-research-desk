"""Explicit capability registry. Only application code can install modules."""
from dataclasses import dataclass
import re
from typing import Callable


@dataclass(frozen=True)
class Endpoint:
    handle: Callable
    remote: bool


class Modules:
    def __init__(self):
        self.routes = {}

    def add(self, name, handle, *, method='POST', remote=False):
        if not re.fullmatch(r'[a-z][a-z0-9/-]*', name) or method not in ('GET','POST'):
            raise ValueError('无效模块接口。')
        key = (method,name)
        if key in self.routes:
            raise ValueError('模块接口重复。')
        self.routes[key] = Endpoint(handle,remote)

    def dispatch(self, handler, name, data):
        endpoint = self.routes.get((handler.command,name))
        if endpoint is None:
            return handler.send_error(404)
        if getattr(handler.server,'private',False) and not endpoint.remote:
            return handler.send_error(403)
        return handler.send(endpoint.handle(data))


def install(modules, desk):
    """Explicitly register trusted app providers. No filesystem discovery or remote loading."""
    modules.add('state',desk.state,method='GET',remote=True)
    modules.add('save',desk.store.save,remote=True)
    modules.add('delete',lambda data:desk.store.save(data,True),remote=True)
    modules.add('respond',desk.store.respond,remote=True)
    modules.add('identity',desk.store.identity,remote=True)
    modules.add('settings',desk.configure,remote=True)
    modules.add('report',desk.reporter.manual,remote=True)
    modules.add('reset',lambda data:desk.store.wallpaper(data.get('rev'),None),remote=True)

    modules.add('clock',desk.clock.read,method='GET',remote=True)
    modules.add('brief',desk.briefs.start,remote=True)
    modules.add('brief/detail',desk.briefs.detail,method='GET',remote=True)
    modules.add('brief/remove',desk.briefs.remove,remote=True)
    modules.add('papers',desk.papers.listing,method='GET',remote=True)
    modules.add('papers/detail',desk.papers.detail,method='GET',remote=True)
    modules.add('papers/search',desk.papers.start,remote=True)
    modules.add('papers/edit',desk.papers.edit,remote=True)
    modules.add('papers/fetch',desk.papers.fetch,remote=True)
    modules.add('phd',desk.phd.listing,method='GET',remote=True)
    modules.add('phd/status',lambda _:desk.phd.backup.status(),method='GET',remote=True)
    modules.add('phd/backup',desk.phd.backup.request,remote=True)
    modules.add('phd/copy',desk.phd.copy,remote=True)
    modules.add('phd/edit',desk.phd.edit,remote=True)
    modules.add('phd/project',desk.phd.project,remote=True)
