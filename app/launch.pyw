"""Double-click entry point for this computer."""
import ctypes
from pathlib import Path
import sys, traceback
root=Path(__file__).resolve().parent.parent
try:
    from server import main
    main()
except Exception as e:
    path=root/'startup.log'
    path.parent.mkdir(exist_ok=True)
    path.write_text(traceback.format_exc(), encoding='utf-8')
    ctypes.windll.user32.MessageBoxW(0, '无法启动 论文工作台。\n请确认 8740 端口可用，以及 Python 3.11、Pillow 和 pypdfium2 已安装。\n\n'+str(e)+'\n\n日志位于 '+str(path), '论文工作台', 16)
    sys.exit(1)
