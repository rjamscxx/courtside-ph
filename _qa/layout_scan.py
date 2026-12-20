# Courtside layout scan: loads a page in WebKit at a set width, runs each step, then runs layout-audit.js.
# Usage: xvfb-run python3 _qa/layout_scan.py URL out.json WIDTH HEIGHT [seed.js] [steps.json-string]
# steps: [{"name":"schedule","js":"setView('schedule')"}, ...]  Needs python3-gi with WebKit2 4.1.
import sys, gi, json
gi.require_version('Gtk','3.0'); gi.require_version('WebKit2','4.1')
from gi.repository import Gtk, WebKit2, GLib
url, out, w, h = sys.argv[1], sys.argv[2], int(sys.argv[3]), int(sys.argv[4])
seed = open(sys.argv[5]).read() if len(sys.argv)>5 and sys.argv[5] else ''
steps = json.loads(sys.argv[6]) if len(sys.argv)>6 else [{"name":"page","js":""}]
import os
audit = open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'layout-audit.js')).read()
win = Gtk.OffscreenWindow(); win.set_default_size(w, h)
wv = WebKit2.WebView.new_with_context(WebKit2.WebContext.new_ephemeral()); wv.set_size_request(w, h); win.add(wv); win.show_all()
results=[]; idx=[0]
def run(js, cb):
    def done(o, r):
        try:
            v = wv.run_javascript_finish(r).get_js_value(); cb(v.to_string())
        except Exception as e: cb('ERR '+str(e))
    wv.run_javascript(js, None, done)
def next_step():
    if idx[0] >= len(steps):
        open(out,'w').write(json.dumps(results)); Gtk.main_quit(); return False
    st = steps[idx[0]]; idx[0]+=1
    def after(_):
        def do_audit():
            def got(s):
                try: d=json.loads(s)
                except Exception: d={'err':s}
                d['step']=st['name']; results.append(d)
                if st.get('shot'):
                    def sd(o,res):
                        wv.get_snapshot_finish(res).write_to_png(st['shot']); GLib.idle_add(next_step)
                    wv.get_snapshot(WebKit2.SnapshotRegion.VISIBLE, WebKit2.SnapshotOptions.NONE, None, sd)
                else: GLib.idle_add(next_step)
            run(audit, got); return False
        GLib.timeout_add(900, do_audit)
    run(st['js'] or 'void 0', after); return False
def loaded(v, ev):
    if ev == WebKit2.LoadEvent.FINISHED:
        def s(): run(seed or 'void 0', lambda _: GLib.timeout_add(1200, next_step)); return False
        GLib.timeout_add(1500, s)
wv.connect('load-changed', loaded); wv.load_uri(url)
GLib.timeout_add(120000, Gtk.main_quit)
Gtk.main()
