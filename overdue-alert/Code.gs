// Overdue alert for the Backcountry app. Runs in your own Google account, for free.
//
// The app saves your check-in time here when you start a trip. If you haven't checked in by then,
// this emails your contacts from your Gmail, even if your phone is dead or has no signal.
// Setup steps: README.md in this folder.

var REPEAT_HOURS = [0, 1, 3] // emails go out at the overdue time, then 1 and 3 hours later
var REMIND_MIN = 30 // you get your own reminder this long before
var KEEP_DAYS = 7
var MIN = 60000

/** Run this once by hand. It asks for permission and starts the timer. */
function setup() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'check') ScriptApp.deleteTrigger(t)
  })
  ScriptApp.newTrigger('check').timeBased().everyMinutes(5).create()
  check()
}

function doGet() {
  return ContentService.createTextOutput('The overdue alert is on. Paste this page’s address into the app, and keep it private: anyone who has it can send email as you.')
}

function doPost(e) {
  var out
  var lock = LockService.getScriptLock()
  try {
    lock.waitLock(20000)
    out = handle(JSON.parse(e.postData.contents), Date.now())
  } catch (err) {
    out = { ok: false, error: String((err && err.message) || err) }
  } finally {
    lock.releaseLock()
  }
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON)
}

function store() { return PropertiesService.getScriptProperties() }
function read(id) { return JSON.parse(store().getProperty('trip:' + id) || 'null') }
function write(id, t) { store().setProperty('trip:' + id, JSON.stringify(t)) }

/** False when the timer that sends the emails was never started or has stopped. */
function timerRuns(now) { return now - Number(store().getProperty('checked') || 0) < 30 * MIN }

function send(to, subject, body, name) {
  MailApp.sendEmail({ to: to.join(','), subject: subject, body: body, name: name })
}

/**
 * Contacts who got an overdue email are owed the news that you're safe or running late. It's saved with the
 * trip until it's sent, so the timer sends it if it fails here.
 */
function tellContacts(id, t) {
  if (!t.notice) return
  send(t.notice.to, t.notice.subject, t.notice.body, t.notice.name)
  delete t.notice
  write(id, t)
}
function tryToTell(id, t) {
  try { tellContacts(id, t) } catch (err) { console.warn(err) }
}

function handle(q, now) {
  if (q.action === 'ping') return { ok: true, timer: timerRuns(now) }
  if (q.action === 'test') {
    var people = checkTo(q.to)
    send(people, q.subject, q.body, q.name)
    return { ok: true, timer: timerRuns(now) }
  }
  if (!/^[\w-]{8,64}$/.test(q.id || '') || !(q.rev > 0)) throw new Error('Bad trip')
  var old = read(q.id)
  // A slow request can arrive after a newer one. The newer one wins.
  if (old && old.rev > q.rev) return { ok: true, stale: true, timer: timerRuns(now) }

  if (q.action === 'set') {
    var to = checkTo(q.to)
    if (!(q.due > now)) throw new Error('The overdue time has already passed')
    var t = { rev: q.rev, due: q.due, dueText: q.dueText, name: q.name, to: to, subject: q.subject, body: q.body, sent: 0, reminded: false }
    if (old && (old.sent > 0 || old.notice)) {
      t.notice = { to: to, name: q.name, subject: q.name + ' is running late but OK', body: q.name + ' checked in and now expects to be back by ' + q.dueText + '. You’ll get another email if they don’t check in by then.' }
    }
    write(q.id, t)
    tryToTell(q.id, t)
    return { ok: true, timer: timerRuns(now) }
  }
  if (q.action === 'cancel') {
    // Forget the plan. Keep the number that stops a late request from setting it again.
    var off = { rev: q.rev, off: now }
    if (old && old.off) off.notice = old.notice
    else if (old && (old.sent > 0 || old.notice)) {
      off.notice = { to: old.to, name: old.name, subject: old.name + ' is out safe', body: old.name + ' checked in. You can stop looking for them. If you called 911 or anyone else, tell them too.' }
    }
    write(q.id, off)
    tryToTell(q.id, off)
    return { ok: true, timer: timerRuns(now) }
  }
  throw new Error('Unknown request')
}

function checkTo(to) {
  if (!Array.isArray(to) || !to.length || to.length > 10) throw new Error('Add 1 to 10 email addresses')
  to.forEach(function (a) { if (!/^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>"]+$/.test(a)) throw new Error('Check this email address: ' + a) })
  return to
}

/** The timer runs this every 5 minutes. */
function check() {
  var lock = LockService.getScriptLock()
  if (!lock.tryLock(60000)) return
  try {
    checkAt(Date.now())
  } finally {
    lock.releaseLock()
  }
}

function checkAt(now) {
  var all = store().getProperties()
  var failed = null
  Object.keys(all).forEach(function (k) {
    if (k.indexOf('trip:') !== 0) return
    var t = JSON.parse(all[k])
    var id = k.slice(5)
    if (now - (t.off || t.due) > KEEP_DAYS * 24 * 60 * MIN) return store().deleteProperty(k)
    // One trip's trouble mustn't stop the others.
    try {
      if (!t.off && t.sent < REPEAT_HOURS.length && now >= t.due + REPEAT_HOURS[t.sent] * 60 * MIN) {
        send(t.to, (t.sent ? 'STILL OVERDUE: ' : 'OVERDUE: ') + t.subject, t.body, t.name)
        t.sent++
        delete t.notice
        write(id, t)
      } else if (t.notice) {
        tellContacts(id, t)
      } else if (!t.off && !t.reminded && t.sent === 0 && now >= t.due - REMIND_MIN * MIN && now < t.due) {
        send([Session.getEffectiveUser().getEmail()], 'Check in by ' + t.dueText, 'Your contacts will be emailed at ' + t.dueText + ' unless you check in. Open Backcountry and tap “I’m out safe”, or move the time if you’re running late.', 'Backcountry')
        t.reminded = true
        write(id, t)
      }
    } catch (err) {
      failed = err
    }
  })
  // Only a check that worked counts, so the app can tell when emails aren't going out.
  if (failed) throw failed
  store().setProperty('checked', String(now))
}
