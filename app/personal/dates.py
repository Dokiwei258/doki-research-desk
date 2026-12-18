"""All desk times are Shanghai wall times, including those entered by remote devices."""
import json
import re
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

ZONE = timezone(timedelta(hours=8))
YEARS = json.loads(Path(__file__).with_name('months.json').read_text('ascii'))
MONTHS = {}
for y in YEARS:
    start = date.fromisoformat(y['start'])
    for index, days in enumerate(y['lengths'], 1):
        leap = y['leap']
        month = index - int(0 < leap <= index)
        MONTHS[y['year'], month, leap == index] = start, days
        start += timedelta(days=days)
MIN_DAY = date.fromisoformat(YEARS[0]['start'])
MAX_DAY = date(2100, 12, 31)


def now():
    return datetime.now(ZONE).replace(tzinfo=None, microsecond=0)


def clock(text):
    if not isinstance(text, str) or not re.fullmatch(r'([01]\d|2[0-3]):[0-5]\d', text):
        raise ValueError('请选择有效时间。')
    return text


def solar(day):
    try:
        value = date.fromisoformat(day)
        if MIN_DAY <= value <= MAX_DAY and value.isoformat() == day:
            return value
    except (ValueError, TypeError):
        pass
    raise ValueError('公历日期须在 1901-02-19 至 2100-12-31 之间。')


def convert(year, month, day, leap):
    item = MONTHS.get((year, month, leap))
    if not item or not 1 <= day <= item[1]:
        raise ValueError('该农历日期不存在，请核对大小月和闰月。')
    return item[0] + timedelta(days=day-1)


def schedule(record, kind):
    lunar = record.get('lunar') if kind == 'event' else None
    if lunar is not None:
        if not isinstance(lunar, dict) or any(type(lunar.get(k)) != int for k in ('year', 'month', 'day')):
            raise ValueError('请填写农历年月日。')
        lunar = {k:lunar[k] for k in ('year','month','day')} | {'leap':lunar.get('leap') is True}
        day = convert(**lunar).isoformat()
    else:
        day = record.get('date', '')
    if kind == 'task' and day == '':
        return dict(date='', time='', lead=-1, lunar=None, annual=False)
    solar(day)
    lead = record.get('lead', 0)
    if type(lead) != int or lead not in (-1, 0, 10, 30, 60, 1440, 4320, 10080):
        raise ValueError('请选择提醒时间。')
    return dict(date=day, time=clock(record.get('time')), lead=lead, lunar=lunar,
                annual=kind == 'event' and record.get('annual') is True)


def occurrences(item, current):
    if not item.get('date') or item['lead'] < 0 or item.get('done'):
        return
    first = solar(item['date'])
    years = range(max(first.year-1,current.year-2), current.year+2) if item['annual'] else [first.year]
    for year in years:
        try:
            if item['lunar']:
                value = convert(**{**item['lunar'], 'year':year})
            else:
                value = first.replace(year=year)
        except ValueError:
            continue
        if value < first or value > MAX_DAY:
            continue
        due = datetime.fromisoformat(f"{value}T{item['time']}")
        # Do not notify about anniversaries that predate this reminder.
        if item['annual'] and due.date() < date.fromisoformat(item['alertFrom']):
            continue
        if item['lead'] > 0:
            yield due, due-timedelta(minutes=item['lead'])
        yield due, due
