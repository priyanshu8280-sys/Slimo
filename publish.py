"""Rebuilds Slimo and publishes it to GitHub.   python publish.py "What changed" """
import hashlib, json, os, re, subprocess, sys
os.chdir(os.path.dirname(os.path.abspath(__file__)))
if len(sys.argv) != 2: sys.exit('Say what changed:  python publish.py "What changed"')
note = sys.argv[1]
def run(*a): subprocess.run(a, check=True)
def ask(*a): return subprocess.run(a, capture_output=True, text=True, encoding='utf8')

# Without the original key the build would make a new one, and phones would refuse the update.
if not (os.path.exists('android/release.jks') and os.path.exists('android/key.properties')):
    sys.exit('The signing key is missing from the android folder. Restore it from your backup first.')
run(sys.executable, 'build_html.py')
run(sys.executable, 'android/build.py')
run('git', 'add', '-A')
if re.search(r'\.jks|\.keystore|key\.properties', ask('git', 'ls-files').stdout): sys.exit('Stopped: a signing key file would be uploaded.')
if ask('git', 'status', '--porcelain').stdout.strip(): run('git', 'commit', '-q', '-m', note)
run('git', 'push', '-q', '-u', 'origin', 'main')
manifest = open('android/AndroidManifest.xml', encoding='utf8').read()
name, code = (re.search(rf'android:version{k}="([^"]+)"', manifest)[1] for k in ('Name', 'Code'))
version = 'v' + name
if ask('gh', 'release', 'view', version).returncode:
    # Installed apps read version.json to find out about the update.
    with open('version.json', 'w', encoding='utf8') as f:
        json.dump({'code': int(code), 'name': name, 'notes': note, 'sha256': hashlib.sha256(open('Slimo.apk', 'rb').read()).hexdigest()}, f)
    # Goes up as a draft first, so phones never see a half-uploaded version.
    run('gh', 'release', 'create', version, 'Slimo.apk', 'Slimo.html', 'version.json', '--target', 'main', '--title', 'Slimo ' + version, '--notes', note, '--draft')
    run('gh', 'release', 'edit', version, '--draft=false', '--latest')
else: print(f'Code uploaded. {version} is already released: raise the version in android/AndroidManifest.xml to release a new APK.')
