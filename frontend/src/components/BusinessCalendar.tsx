import { useCallback, useEffect, useMemo, useState } from "react";
import { apiRequest } from "../api";

interface PropertyCalendar {
  id: string; name: string; timezone: string; businessStartMinute: number | null;
  businessEndMinute: number | null; workingDays: number[];
  shutdownWindows: Shutdown[];
}
interface Holiday { id: string; name: string; date: string; isSample: boolean }
interface Shutdown { id: string; dayOfWeek: number; startMinute: number; endMinute: number }
interface CalendarData { properties: PropertyCalendar[]; holidays: Holiday[] }
const weekdays = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const zones = ["UTC", ...(() => { try { return Intl.supportedValuesOf("timeZone"); } catch { return ["Asia/Kolkata", "America/New_York", "Europe/London"]; } })()];
const minuteValue = (value: string) => { const [hour, minute] = value.split(":").map(Number); return hour * 60 + minute; };
const timeValue = (value: number) => `${String(Math.floor(value / 60) % 24).padStart(2, "0")}:${String(value % 60).padStart(2, "0")}`;

export function BusinessCalendar({ token }: { token: string }) {
  const [data, setData] = useState<CalendarData>({ properties: [], holidays: [] });
  const [selectedId, setSelectedId] = useState("");
  const [month, setMonth] = useState(() => new Date(new Date().getFullYear(), new Date().getMonth(), 1));
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [holidayName, setHolidayName] = useState("");
  const [holidayDate, setHolidayDate] = useState("");
  const [editingHoliday, setEditingHoliday] = useState<string | null>(null);
  const [shutdownDay, setShutdownDay] = useState<number | "">("");
  const [shutdownStart, setShutdownStart] = useState("");
  const [shutdownEnd, setShutdownEnd] = useState("");
  const [editingShutdown, setEditingShutdown] = useState<string | null>(null);
  const property = data.properties.find((item) => item.id === selectedId);

  const refresh = useCallback(async () => {
    setLoading(true); setError("");
    const response = await apiRequest<CalendarData>("/api/v1/business-calendar", {}, token);
    if (response.success && response.data) {
      setData(response.data);
      setSelectedId((current) => current || response.data!.properties[0]?.id || "");
    } else setError(response.error || "Could not load the business calendar");
    setLoading(false);
  }, [token]);
  useEffect(() => { void Promise.resolve().then(refresh); }, [refresh]);

  const call = async (path: string, method: string, body?: unknown) => {
    setSaving(true); setError(""); setNotice("");
    const response = await apiRequest(path, { method, ...(body ? { body: JSON.stringify(body) } : {}) }, token);
    if (!response.success) setError(response.error || "The change could not be saved");
    else { setNotice(response.message || "Saved"); await refresh(); }
    setSaving(false);
    return response.success;
  };

  const monthHolidays = useMemo(() => data.holidays.filter((holiday) => {
    const date = new Date(`${holiday.date.slice(0, 10)}T00:00:00`);
    return date.getFullYear() === month.getFullYear() && date.getMonth() === month.getMonth();
  }), [data.holidays, month]);
  const calendarCells = useMemo(() => {
    const first = new Date(month.getFullYear(), month.getMonth(), 1).getDay();
    const count = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
    return [...Array(first).fill(null), ...Array.from({ length: count }, (_, index) => index + 1)];
  }, [month]);
  const shutdownCount = data.properties.reduce((sum, item) => sum + item.shutdownWindows.length, 0);

  const saveHours = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault(); if (!property) return;
    const form = new FormData(event.currentTarget);
    const workingDays = weekdays.map((_, index) => form.get(`day-${index}`) === "on" ? index : -1).filter((day) => day >= 0);
    await call(`/api/v1/business-calendar/properties/${property.id}/hours`, "PUT", {
      timezone: form.get("timezone"), businessStartMinute: minuteValue(String(form.get("opening"))),
      businessEndMinute: minuteValue(String(form.get("closing"))), workingDays,
    });
  };
  const saveHoliday = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault(); if (!holidayName.trim() || !holidayDate) return;
    const ok = await call(`/api/v1/business-calendar/holidays${editingHoliday ? `/${editingHoliday}` : ""}`, editingHoliday ? "PUT" : "POST", { name: holidayName.trim(), date: holidayDate });
    if (ok) { setHolidayName(""); setHolidayDate(""); setEditingHoliday(null); }
  };
  const editHoliday = (holiday: Holiday) => { setEditingHoliday(holiday.id); setHolidayName(holiday.name); setHolidayDate(holiday.date.slice(0, 10)); };
  const saveShutdown = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault(); if (!property || shutdownDay === "") return;
    const ok = await call(`/api/v1/business-calendar/${editingShutdown ? `shutdowns/${editingShutdown}` : `properties/${property.id}/shutdowns`}`, editingShutdown ? "PUT" : "POST", { dayOfWeek: shutdownDay, startMinute: minuteValue(shutdownStart), endMinute: minuteValue(shutdownEnd) });
    if (ok) setEditingShutdown(null);
  };
  const editShutdown = (item: Shutdown) => { setEditingShutdown(item.id); setShutdownDay(item.dayOfWeek); setShutdownStart(timeValue(item.startMinute)); setShutdownEnd(timeValue(item.endMinute)); };

  return <section className="business-calendar-page" id="business-calendar">
    <header className="calendar-page-heading"><div><span className="eyebrow">OPERATIONS CONFIGURATION</span><h2>Business hours &amp; calendar</h2><p>Configure property working time, holidays and recurring warehouse shutdowns.</p></div><label>Property<select value={selectedId} onChange={(event) => setSelectedId(event.target.value)} disabled={loading || !data.properties.length}>{data.properties.map((item) => <option value={item.id} key={item.id}>{item.name}</option>)}</select></label></header>
    {error && <div className="alert alert-error" role="alert">{error}</div>}{notice && <div className="alert alert-success" role="status">{notice}</div>}
    {loading ? <div className="calendar-loading" role="status">Loading calendar configuration…</div> : !property ? <div className="calendar-empty">No properties are available for this organisation.</div> : <>
      <div className="calendar-summary"><article><span>Selected property</span><strong>{property.name}</strong><small>{property.timezone}</small></article><article><span>Holidays</span><strong>{data.holidays.length}</strong><small>Organisation calendar</small></article><article><span>Shutdown schedules</span><strong>{shutdownCount}</strong><small>Across properties</small></article><article><span>Schedule status</span><strong>{property.businessStartMinute == null ? "Needs setup" : "Configured"}</strong><small>{property.workingDays.length} working days</small></article></div>
      <form key={property.id} className="calendar-panel" onSubmit={saveHours}><div className="calendar-panel-heading"><div><h3>Business hours</h3><p>These are the local operating hours used by business-time calculations.</p></div></div><div className="calendar-hours-grid"><label>Timezone<select name="timezone" defaultValue={property.timezone}>{zones.includes(property.timezone) ? null : <option value={property.timezone}>{property.timezone}</option>}{zones.map((zone) => <option key={zone}>{zone}</option>)}</select></label><label>Opens<input name="opening" type="time" required defaultValue={property.businessStartMinute == null ? "" : timeValue(property.businessStartMinute)} /></label><label>Closes<input name="closing" type="time" required defaultValue={property.businessEndMinute == null ? "" : timeValue(property.businessEndMinute)} /></label></div><fieldset className="calendar-days"><legend>Working days</legend>{weekdays.map((day, index) => <label key={day}><input type="checkbox" name={`day-${index}`} defaultChecked={property.workingDays.includes(index)} />{day.slice(0, 3)}</label>)}</fieldset><button className="btn-primary" disabled={saving}>{saving ? "Saving…" : "Save business hours"}</button></form>
      <div className="calendar-columns"><section className="calendar-panel"><div className="calendar-panel-heading"><div><h3>Holiday calendar</h3><p>Organisation-wide holidays pause normal business-time counting.</p></div><div className="calendar-month-nav"><button type="button" aria-label="Previous month" onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() - 1, 1))}>‹</button><strong>{month.toLocaleDateString(undefined, { month: "long", year: "numeric" })}</strong><button type="button" aria-label="Next month" onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() + 1, 1))}>›</button></div></div><div className="calendar-grid">{weekdays.map((day) => <b key={day}>{day.slice(0, 2)}</b>)}{calendarCells.map((day, index) => { const iso = day ? `${month.getFullYear()}-${String(month.getMonth() + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}` : ""; const holiday = data.holidays.find((item) => item.date.slice(0, 10) === iso); return <div className={holiday ? "calendar-day holiday" : "calendar-day"} key={`${index}-${day ?? "blank"}`} title={holiday?.name}>{day}{holiday && <i />}</div>; })}</div><form className="calendar-inline-form" onSubmit={saveHoliday}><label>Holiday name<input value={holidayName} onChange={(event) => setHolidayName(event.target.value)} maxLength={120} required /></label><label>Date<input type="date" value={holidayDate} onChange={(event) => setHolidayDate(event.target.value)} required /></label><button className="btn-primary" disabled={saving}>{editingHoliday ? "Update holiday" : "Add holiday"}</button>{editingHoliday && <button type="button" className="btn-cancel" onClick={() => { setEditingHoliday(null); setHolidayName(""); setHolidayDate(""); }}>Cancel</button>}</form><ul className="calendar-record-list">{monthHolidays.map((holiday) => <li key={holiday.id}><span><b>{holiday.name}</b><small>{new Date(`${holiday.date.slice(0, 10)}T00:00:00`).toLocaleDateString()}{holiday.isSample ? " · Sample" : ""}</small></span><button type="button" onClick={() => editHoliday(holiday)}>Edit</button><button type="button" disabled={saving} onClick={() => { if (window.confirm(`Delete holiday “${holiday.name}”?`)) void call(`/api/v1/business-calendar/holidays/${holiday.id}`, "DELETE"); }}>Delete</button></li>)}</ul>{!monthHolidays.length && <p className="calendar-empty">No holidays in this month.</p>}</section>
      <section className="calendar-panel"><div className="calendar-panel-heading"><div><h3>Warehouse shutdowns</h3><p>Recurring windows can cross midnight. Overnight windows use an end time earlier than the start.</p></div></div><form className="calendar-inline-form" onSubmit={saveShutdown}><label>Day<select value={shutdownDay} required onChange={(event) => setShutdownDay(event.target.value === "" ? "" : Number(event.target.value))}><option value="" disabled>Choose day</option>{weekdays.map((day, index) => <option value={index} key={day}>{day}</option>)}</select></label><label>Starts<input type="time" value={shutdownStart} onChange={(event) => setShutdownStart(event.target.value)} required /></label><label>Ends<input type="time" value={shutdownEnd} onChange={(event) => setShutdownEnd(event.target.value)} required /></label><button className="btn-primary" disabled={saving}>{editingShutdown ? "Update window" : "Add window"}</button>{editingShutdown && <button type="button" className="btn-cancel" onClick={() => setEditingShutdown(null)}>Cancel</button>}</form><ul className="calendar-record-list">{property.shutdownWindows.map((item) => <li key={item.id}><span><b>{weekdays[item.dayOfWeek]}</b><small>{timeValue(item.startMinute)} – {timeValue(item.endMinute)}{item.endMinute < item.startMinute ? " · Overnight" : ""}</small></span><button type="button" onClick={() => editShutdown(item)}>Edit</button><button type="button" disabled={saving} onClick={() => { if (window.confirm("Delete this shutdown schedule?")) void call(`/api/v1/business-calendar/shutdowns/${item.id}`, "DELETE"); }}>Delete</button></li>)}</ul>{!property.shutdownWindows.length && <p className="calendar-empty">No shutdown windows for this property.</p>}</section></div>
    </>}
  </section>;
}
