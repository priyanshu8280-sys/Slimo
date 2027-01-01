"""Builds Slimo.apk from ../compressor and this folder, using the tools that come with Android Studio.
Run:  python android/build.py"""
import glob, os, secrets, shutil, subprocess, tempfile, zipfile
here = os.path.dirname(os.path.abspath(__file__)); root = os.path.dirname(here)
sdk = os.environ.get('ANDROID_HOME') or os.path.expandvars(r'%LOCALAPPDATA%\Android\Sdk')
tools = os.path.join(sdk, 'build-tools', '36.0.0'); jar = os.path.join(sdk, 'platforms', 'android-36', 'android.jar')
java = os.environ.get('JAVA_HOME') or r'C:\Program Files\Android\Android Studio\jbr'
env = {**os.environ, 'JAVA_HOME': java, 'PATH': os.path.join(java, 'bin') + os.pathsep + os.environ['PATH']}
def run(*a): subprocess.run(a, check=True, env=env)
J = lambda n: os.path.join(java, 'bin', n + '.exe'); T = lambda n: os.path.join(tools, n)
def lib(n, main, *a): run(J('java'), '-cp', os.path.join(tools, 'lib', n), main, *a)

# Signing key: made once. Updates only install over the old app when signed with this same key.
props, store = os.path.join(here, 'key.properties'), os.path.join(here, 'release.jks')
if not os.path.exists(store):
    with open(props, 'w') as f: f.write('password=' + secrets.token_urlsafe(24) + '\n')
    pw = open(props).read().split('=', 1)[1].strip()
    run(J('keytool'), '-genkeypair', '-keystore', store, '-alias', 'app', '-keyalg', 'RSA', '-keysize', '3072', '-validity', '10950',
        '-storepass', pw, '-keypass', pw, '-dname', 'CN=File Compressor')

with tempfile.TemporaryDirectory() as t:
    P = lambda *a: os.path.join(t, *a)
    shutil.copytree(os.path.join(root, 'compressor'), P('assets'))
    with open(P('assets', 'index.html'), encoding='utf8') as f: html = f.read()
    html = '\n'.join(l for l in html.split('\n') if 'fonts.googleapis' not in l)  # offline app: use the phone's own fonts
    with open(P('assets', 'index.html'), 'w', encoding='utf8') as f: f.write(html)
    run(T('aapt2.exe'), 'compile', '--dir', os.path.join(here, 'res'), '-o', P('res.zip'))
    run(T('aapt2.exe'), 'link', '-I', jar, '--manifest', os.path.join(here, 'AndroidManifest.xml'), '-A', P('assets'), '--java', P('gen'), '-o', P('a.apk'), P('res.zip'))
    run(J('javac'), '-encoding', 'UTF-8', '-nowarn', '-Xlint:-options', '-source', '17', '-target', '17', '-cp', jar, '-d', P('cls'),
        *glob.glob(os.path.join(here, '*.java')), *glob.glob(P('gen', '**', 'R.java'), recursive=True))
    os.mkdir(P('dex'))
    lib('d8.jar', 'com.android.tools.r8.D8', '--release', '--min-api', '29', '--lib', jar, '--output', P('dex'), *glob.glob(P('cls', '**', '*.class'), recursive=True))
    # Rewritten in full (not appended to) so every header is consistent; stored entries stay stored.
    with zipfile.ZipFile(P('a.apk')) as old, zipfile.ZipFile(P('full.apk'), 'w') as z:
        for i in old.infolist(): z.writestr(i.filename, old.read(i), i.compress_type)
        z.write(P('dex', 'classes.dex'), 'classes.dex', zipfile.ZIP_DEFLATED)
    run(T('zipalign.exe'), '-f', '-P', '16', '4', P('full.apk'), P('b.apk'))
    out = os.path.join(root, 'Slimo.apk')
    with open(props) as f, open(P('pw'), 'w') as g: g.write(f.read().split('=', 1)[1].strip())
    lib('apksigner.jar', 'com.android.apksigner.ApkSignerTool', 'sign', '--ks', store, '--ks-key-alias', 'app', '--ks-pass', 'file:' + P('pw'),
        '--v2-signing-enabled', 'true', '--out', P('c.apk'), P('b.apk'))
    lib('apksigner.jar', 'com.android.apksigner.ApkSignerTool', 'verify', '--verbose', P('c.apk'))
    shutil.copy(P('c.apk'), out)
    print(out, os.path.getsize(out))
