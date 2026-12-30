import hashlib,json,os,re,stat,subprocess,sys,tomllib
from pathlib import Path
stage='private proof path'
def need(v):
    if not v: raise ValueError('refused')
def plain(p, file=False):
    p=Path(p)
    s=p.lstat()
    need(not p.is_symlink() and not (getattr(s,'st_file_attributes',0) & 0x400))
    need(stat.S_ISREG(s.st_mode) if file else stat.S_ISDIR(s.st_mode))
    return p
def physical(value,file=False):
    need(isinstance(value,str) and value and not any(x in ('.','..') for x in value.replace('\\','/').split('/')))
    p=Path(value)
    need(p.is_absolute())
    plain(p,file)
    for parent in p.parents:
        plain(parent)
    need(str(p.resolve(strict=True))==str(p))
    return p
def pairs(items):
    result={}
    for k,v in items:
        need(k not in result)
        result[k]=v
    return result
def reject_constant(v):
    raise ValueError('nonstandard JSON')
def decode(b):
    result=json.loads(b,object_pairs_hook=pairs,parse_constant=reject_constant)
    def finite(x):
        if isinstance(x,float):
            need(__import__('math').isfinite(x))
        elif isinstance(x,list):
            for value in x: finite(value)
        elif isinstance(x,dict):
            for value in x.values(): finite(value)
    finite(result)
    return result
def read_json(p,max_bytes=64*1024*1024):
    p=plain(p,True)
    need(0<p.stat().st_size<=max_bytes)
    data=decode(p.read_text(encoding='utf-8'))
    need(type(data) is dict)
    return data
def canonical(d):
    return hashlib.sha256(json.dumps(d,sort_keys=True,separators=(',',':'),ensure_ascii=False).encode('utf-8')).hexdigest()
def git(*args):
    return subprocess.check_output(['git',*args],stderr=subprocess.DEVNULL)
def clean_path_set(raw):
    return {x.decode('utf-8',errors='strict') for x in raw.split(b'\0') if x}
def blob(data):
    return hashlib.sha1(('blob '+str(len(data))+'\0').encode('ascii')+data).hexdigest()
def canonical_blob(p,expected,rel,max_bytes=4*1024*1024):
    path=physical(str(p),True)
    need(path.stat().st_size<=max_bytes)
    raw=path.read_bytes()
    if blob(raw)!=expected:
        normalized=raw.replace(b'\r\n',b'\n')
        need(raw!=normalized and b'\r' not in normalized and b'\0' not in normalized and blob(normalized)==expected)
        if rel is not None:
            # Exact Git checkout normalization, never an arbitrary
            # transform or claim of raw byte equality.
            need(git('hash-object','--path='+rel,rel).decode().strip()==expected)
def absent(path):
    try: path.lstat()
    except FileNotFoundError: return
    raise ValueError('unexpected path')
def config_gate():
    # Cargo probes ancestors of its cwd and its own home. Also
    # reject submanifest configurations and project/home symlink aliases.
    directories=set()
    for path in (repo,app_manifest.parent,preview_manifest.parent):
        directories.update((path,*path.parents))
    home=physical(str(Path.home()),False)
    configured=os.environ.get('CARGO_HOME')
    cargo_home=Path(configured) if configured is not None else home/'.cargo'
    need(cargo_home.is_absolute())
    need(physical(str(cargo_home))==cargo_home)
    config_dirs={p/'.cargo' for p in directories}|{cargo_home}
    for directory in config_dirs:
        try: directory.lstat()
        except FileNotFoundError: continue
        physical(str(directory))
        for name in ('config','config.toml'):
            absent(directory/name)
    need(not any(name in os.environ for name in ('RUSTC','RUSTFLAGS','RUSTDOCFLAGS','RUSTC_WRAPPER','RUSTC_WORKSPACE_WRAPPER','RUSTUP_OVERRIDE_HOST_TRIPLE','CARGO_ENCODED_RUSTFLAGS','CARGO_TARGET_DIR','CARGO_BUILD_TARGET','CARGO_BUILD_RUSTC','CARGO_BUILD_RUSTC_WRAPPER','CARGO_BUILD_RUSTC_WORKSPACE_WRAPPER','BASH_ENV','ENV','MANUS_SELECTED_PROCESS_TEST_CHILD')))
    # Fixed sanitizer does not forward target runners, registry,
    # alternate sources, Cargo aliases or config environment keys.
    need(not any(name.upper().startswith(('CARGO_TARGET_','CARGO_ALIAS_','CARGO_SOURCE_','CARGO_REGISTRY_','CARGO_REGISTRIES_','CARGO_PROFILE_','CARGO_TERM_')) for name in os.environ))
def one_package(meta,name,manifest):
    m=physical(str(manifest.resolve(strict=True)),True)
    choices=[p for p in meta['packages'] if p.get('name')==name and p.get('source') is None and p.get('version')=='0.1.0']
    need(len(choices)==1)
    p=choices[0]
    need(physical(p['manifest_path'],True)==m and isinstance(p['id'],str) and 0<len(p['id'])<=2048)
    return p
def verify_lock(meta):
    verify_stage_c_existing_sha2_lock_delta()
    lock=tomllib.loads(physical(str(app_manifest.parent/'Cargo.lock'),True).read_text(encoding='utf-8'))
    packages=lock['package']
    need(type(packages) is list and 2<=len(packages)<=4096)
    versions={}
    for p in packages:
        key=(p['name'],p['version'],p.get('source'))
        need(key not in versions)
        versions[key]=p
    registry='registry+https://github.com/rust-lang/crates.io-index'
    need({(n,v) for n,v,src in versions if src is None}=={('manus-tauri','0.1.0'),('manus-windows-window-preview','0.1.0')})
    need(all(src in (None,registry) for n,v,src in versions))
    for name,version,checksum in (
        ('png','0.17.16','82151a2fc869e011c153adc57cf2789ccb8d9906ce52c0b39a6b5697749d7526'),
        ('sha2','0.10.9','a7507d819769d01a365ab707794a4084392c824f54a7a6a7862f8c3d0892b283'),
        ('windows','0.62.2','527fadee13e0c05939a6a05d5bd6eec6cd2e3dbd648b9f8e447c6518133d8580'),
        ('windows-capture','2.0.1','09046acbe9b6d039cde50e8c8178d95bb0f9b33ed7feccc4465dadc5404b31b4')):
        need(versions[(name,version,registry)]['checksum']==checksum)
    need(set(versions[('manus-windows-window-preview','0.1.0',None)]['dependencies'])=={'png 0.17.16','sha2 0.10.9','windows 0.62.2','windows-capture'})
    metadata={}
    for p in meta['packages']:
        need(p['id'] not in metadata and (p['name'],p['version'],p.get('source')) in versions)
        metadata[p['id']]=p
    need({p['id'] for p in metadata.values() if p.get('source') is None}=={app['id'],preview['id']})
    nodes={}
    for n in meta['resolve']['nodes']:
        need(n['id'] not in nodes and n['id'] in metadata)
        nodes[n['id']]=n
    need(meta['resolve']['root']==app['id'] and meta['workspace_members']==[app['id']])
    app_edges=nodes[app['id']]['deps']
    need(sum(1 for e in app_edges if e['pkg']==preview['id'])==1)
    actual=set()
    for d in nodes[preview['id']]['deps']:
        p=metadata[d['pkg']]
        need(p.get('source')==registry)
        pair=(p['name'],p['version'])
        need(pair not in actual)
        if pair==('windows','0.62.2'):
            # Exact diagnostic manifest and all required generated features;
            # transitive features may be present but no required one absent.
            required_features=["Foundation_Metadata","Graphics_Capture","Win32_Foundation","Win32_Graphics_Dwm","Win32_System_Threading","Win32_UI_Controls","Win32_UI_WindowsAndMessaging","Win32_UI_Accessibility","Win32_Graphics_Gdi","Win32_System_Com","Win32_System_Variant","Win32_System_Ole","Win32_System_LibraryLoader","Win32_System_RemoteDesktop","Win32_System_StationsAndDesktops","Win32_UI_HiDpi","Win32_UI_Input_KeyboardAndMouse","Win32_Storage_FileSystem","Win32_System_Console","Win32_System_IO","Win32_System_JobObjects"]
            need(set(required_features)<=set(nodes[d['pkg']]['features']))
        actual.add(pair)
    need(actual=={('png','0.17.16'),('sha2','0.10.9'),('windows','0.62.2'),('windows-capture','2.0.1')})
def file_receipt(path):
    path=physical(str(path),True)
    before=path.stat()
    need(0<before.st_size<=512*1024*1024)
    hasher=hashlib.sha256()
    count=0
    ident=lambda st:(st.st_dev,st.st_ino,st.st_size,st.st_mtime_ns)
    with path.open('rb') as stream:
        need(ident(os.fstat(stream.fileno()))==ident(before))
        for block in iter(lambda:stream.read(1024*1024),b''):
            count+=len(block)
            need(count<=512*1024*1024)
            hasher.update(block)
        need(ident(os.fstat(stream.fileno()))==ident(before))
    after=physical(str(path),True).stat()
    need(count==before.st_size and ident(before)==ident(after))
    return {'path':str(path),'identity':list(ident(after)),'sha256':hasher.hexdigest()}
def text_lines(path):
    path=plain(path,True)
    need(path.stat().st_size<=16*1024*1024)
    raw=path.read_bytes()
    need(b'\0' not in raw)
    raw=raw.replace(b'\r\n',b'\n')
    need(b'\r' not in raw)
    return [line.strip() for line in raw.decode('utf-8','strict').split('\n')]

source_sha=os.environ.get('MANUS_PUBLIC_OPEN_VERIFIED_SHA','')
ACTUAL_SOURCE_COUNT=837
ACTUAL_CHECKER_RELPATH='tests/native-fixtures/owned_stage_c_compile_check.py'
pins={".github/scripts/public-native-build-env.sh":"5f2503874acf402ff3cb28486be2d8feb765b2a3","src-tauri/Cargo.toml":"7fcb0e106b56c6582195d913ab1f81991d0f4386","src-tauri/Cargo.lock":"bcc9c69c31d8d60c032c5385b4445d5bdbb970df","src-tauri/windows-window-preview/Cargo.toml":"aae240352e8eae0515fdcaa837797f65b3e89b07","src-tauri/windows-window-preview/src/lib.rs":"f9f566dd0bec5fbaf153123263098bf2701f5bbf","src-tauri/windows-window-preview/src/picker.rs":"5acb6f39e3a75b5c1eae991c98bba87c6da94727","src-tauri/windows-window-preview/src/picker_receipt.rs":"7d1e978a21ed0cb4b8493d7bfb740fabd6625732","src-tauri/windows-window-preview/src/selected_process.rs":"587cff6e604ff1b8614fab90fb19f63ba0abdffa","src-tauri/windows-window-preview/src/gate.rs":"91e7dac30b0318c34f532521f9904c8b5b58af91","src-tauri/windows-window-preview/src/picker_layout.rs":"e08b10bdf0bea6f61d1880efedbe4a65142ffcbd","src-tauri/windows-window-preview/src/freefall_mapping.rs":"a31544d8b5d189f8330f66ddf4cd58c27395ecf3","src-tauri/windows-window-preview/src/freefall_sample.rs":"e906f7abcc9b94aeb447a5719f6482a2364f85f7","src-tauri/src/native_window_preview.rs":"8a3839f25aada26b651aff28bf6aa0ab06a09743","src-tauri/src/main.rs":"4111b510275396c082894690ee6ec1ea93cd7dd0","src-tauri/build.rs":"0aa796146fe8e1d8786a307426e35358458afaf2","src-tauri/capabilities/default.json":"5c0f3b68303e478f4fc1afdffd7d94f88d8e0182","src-tauri/tauri.conf.json":"b4303cc741c4a063619fb785e361cb047bc51bb2","src-tauri/gen/schemas/acl-manifests.json":"43da9ef60645a86b7c8ba013862edba31d1acba7","src-tauri/gen/schemas/capabilities.json":"87ddae222f7234be4f0b7631e62150ae5229316a","src-tauri/gen/schemas/desktop-schema.json":"260dbe05a61b0eed0a422be8b04605d44989e142","src-tauri/gen/schemas/windows-schema.json":"260dbe05a61b0eed0a422be8b04605d44989e142","package.json":"a6a81d0242fa1768e7e0128691d0e47aab37d913","package-lock.json":"2a89ba7d18705711d0d015e06a2a7781526d72dd","public/licenses/freefall-mit.txt":"87ad63f884afba7ccea1ef3dade5e8a0885d172f","public/licenses/windows-capture-2.0.1-mit.txt":"fd167720fc509e563d560565a1a712111d4ccf75","src-tauri/windows-window-preview/src/owned_capture_receipt.rs":"bb5b960299b6260e122d52b084a21cb1fdc2d30d","src-tauri/windows-window-preview/src/owned_marker_png.rs":"fc853541053cd6ec002d328ed2b446d4bd6a3476","src-tauri/windows-window-preview/src/owned_picker_box_witness.rs":"12ce2aa1e6adecc2d1bf1ff315e1d82b27600db9","tests/native-fixtures/window_inspection_marker.rs":"30c3fff1d426e4c65fe03f33672e8ec1c8a1a693","tests/native-fixtures/windows-inspection-marker.ps1":"9b1394313a19192ec661aa158b2ccdb17e1969bd","src-tauri/windows-window-preview/src/owned_onset_deadline.rs":"e2359498ac9abe7fb283514714206b9fd6292b7f","src-tauri/windows-window-preview/src/owned_gui_caller.rs":"fb97500bfcd28179c2ada3562008caf62b984c4d","src-tauri/windows-window-preview/src/owned_gui_host_wire.rs":"fbe644f5e0099b83d40b57b09ba05f11c26cc93f","tests/native-fixtures/owned_marker_target_a.cs":"2a1b5c451f9587f48623b8f60da36eda8eb5f113","tests/native-fixtures/owned_marker_decoy_b.cs":"fe9fb258a1c02be8efb2e3c5d9e85754e11d58b2","tests/native-fixtures/owned_marker_stage_c.cs":"a3c61d822507c63f31219c9546a63a912972e605","tests/native-fixtures/owned_stage_c_wire.py":"29ff499c5faff6fdb9b7cc0e8b812b0c29cf7251","tests/native-fixtures/owned_stage_c_host.py":"a04c5b5af6c7f7b5af5cf1c41cecd93f3afd5f6c","tests/native-fixtures/owned_stage_c_wire_cases.py":"5e47ca06ddf005ea9e53245565bda7bd1c3ea3b2","tests/native-fixtures/owned_stage_c_trust.ps1":"366cc5d9b6ae884c93ab516765b503b5ba5c5d94","tests/native-fixtures/owned_stage_c_root_acl.ps1":"40ea4decc483c09b1c05a486624712ac1cea6583","tests/native-fixtures/owned_stage_c_outer_wire.py":"e1bf0920f59a365784d71358769a7a41f0475b93","tests/native-fixtures/owned_stage_c_outer_supervisor.py":"ff6b2bb7cbb37587d1c7aa3ffab4b0a2f1741edb","tests/native-fixtures/owned_stage_c_outer_child.py":"c1e14140ae341849b4fec4bfd78f94de59e16852"}
def source_inventory(phase):
    need(phase in ('pre','metadata','rust','final'))
    need(re.fullmatch(r'[0-9a-f]{40}',source_sha) and git('rev-parse','HEAD').decode().strip()==source_sha)
    # Shallow checkout still contains the actual commit's parent record.
    raw_commit=git('cat-file','-p','HEAD').split(b'\n\n',1)[0]
    need([x for x in raw_commit.splitlines() if x.startswith(b'parent ')]==[b'parent 29ee415be3427d57f9bd9b1c5dfcc2130559e805'])
    need(all(rec.startswith(b'H ') for rec in git('ls-files','-v','-z').split(b'\0') if rec))
    need(not git('diff','--cached','--name-only','-z','HEAD','--'))
    need(not git('diff','--name-only','--no-renames','-z','HEAD','--'))
    expected={}
    index={}
    for raw in git('ls-tree','-r','-z','HEAD').split(b'\0'):
        if not raw: continue
        m=re.fullmatch(rb'100644 blob ([0-9a-f]{40})\t(.+)',raw)
        need(m is not None)
        rel=m[2].decode('utf-8','strict')
        need(rel not in expected and not any(part in ('','.','..') for part in rel.split('/')) and '\\' not in rel and ':' not in rel)
        expected[rel]=m[1].decode()
    for raw in git('ls-files','--stage','-z').split(b'\0'):
        if not raw: continue
        m=re.fullmatch(rb'100644 ([0-9a-f]{40}) 0\t(.+)',raw)
        need(m is not None)
        rel=m[2].decode('utf-8','strict')
        need(rel not in index)
        index[rel]=m[1].decode()
    need(len(expected)==837 and index==expected and len({p.casefold() for p in expected})==837)
    need(all(expected.get(p)==b for p,b in pins.items()))
    checker_rel='tests/native-fixtures/owned_stage_c_compile_check.py'
    checker_blob=expected.get(checker_rel)
    need(re.fullmatch(r'[0-9a-f]{40}',checker_blob or '') and git('rev-parse','HEAD:'+checker_rel).decode().strip()==checker_blob)
    private_checker=physical(str(proof/'check.py'),True)
    need(0<private_checker.stat().st_size<=131072 and blob(private_checker.read_bytes())==checker_blob)
    for rel,b in expected.items(): canonical_blob(repo.joinpath(*rel.split('/')),b,rel)
    # Bounded physical traversal of tracked parent directories. No scan of
    # the Git object database or any compiler output tree.
    children={'':{}}
    def add(rel,leaf):
        parts=rel.split('/')
        need(0<len(parts)<=32 and not any(p in ('','.','..') or '\\' in p or ':' in p for p in parts))
        for i,name in enumerate(parts):
            parent='/'.join(parts[:i])
            kind='directory' if i<len(parts)-1 else leaf
            entries=children.setdefault(parent,{})
            if name in entries: need(entries[name]==kind)
            else: entries[name]=kind
            if kind=='directory': children.setdefault('/'.join(parts[:i+1]),{})
    for rel in expected: add(rel,'file')
    add('.git','opaque')
    if phase=='metadata': add('src-tauri/target','optional-opaque')
    elif phase in ('rust','final'): add('src-tauri/target','opaque')
    need(1<=len(children)<=2048 and sum(len(v) for v in children.values())<=4096)
    for rel,entries in children.items():
        directory=repo if rel=='' else repo.joinpath(*rel.split('/'))
        need(physical(str(directory)).is_relative_to(repo))
        need(len(entries)==len({n.casefold() for n in entries}))
        seen=set()
        with os.scandir(directory) as stream:
            for entry in stream:
                need(len(seen)<len(entries) and entry.name in entries and entry.name not in seen)
                need(physical(str(directory/entry.name),entries[entry.name]=='file').is_relative_to(repo))
                seen.add(entry.name)
        required={n for n,k in entries.items() if k!='optional-opaque'}
        need(required<=seen<=set(entries))
    # No generated ACL files or app build roots are permitted in this
    # diagnostic. It compiles only the preview unit harness.
    for p in (repo/'node_modules',repo/'dist',preview_manifest.parent/'target',preview_manifest.parent/'Cargo.lock'):
        absent(p)
    if phase=='pre': absent(target_root)

def metadata():
    global app,preview
    meta=read_json(proof/'meta.json')
    need(physical(meta['workspace_root'])==app_manifest.parent and Path(meta['target_directory'])==target_root)
    app=one_package(meta,'manus-tauri',app_manifest)
    preview=one_package(meta,'manus-windows-window-preview',preview_manifest)
    verify_lock(meta)
    return meta

def inspect_harness():
    path=plain(proof/'rust.jsonl',True)
    need(0<path.stat().st_size<=64*1024*1024)
    completed=[]
    candidates=[]
    with path.open('rb') as stream:
        for i,line in enumerate(stream):
            need(i<100000 and len(line)<=4*1024*1024)
            if not line.lstrip().startswith(b'{'):
                text=line.decode('utf-8','strict').strip()
                need(not text.startswith(('Running ','running ','test ','test result:')))
                continue
            message=decode(line.decode('utf-8','strict'))
            need(type(message) is dict)
            if message.get('reason')=='build-finished': completed.append(message)
            if message.get('reason') in ('compiler-artifact','build-script-executed'):
                # Do not accept product Tauri app compilation as the narrow gate.
                need(message.get('package_id')!=app['id'])
                if message.get('package_id')==preview['id'] and message.get('reason')=='compiler-artifact':
                    candidates.append(message)
    need(len(completed)==1 and completed[0].get('success') is True and len(candidates)==1)
    m=candidates[0]
    need(m['target']['kind']==['lib'] and m['target']['name']=='manus_windows_window_preview'
        and m['profile']['test'] is True and m.get('fresh') is False
        and physical(m['manifest_path'],True)==preview_manifest
        and physical(m['target']['src_path'],True)==preview_manifest.parent/'src'/'lib.rs')
    binary=physical(m['executable'],True)
    rel=binary.relative_to(target_root).parts
    if rel and rel[0]=='x86_64-pc-windows-msvc': rel=rel[1:]
    deps=len(rel)==3 and rel[:2]==('release','deps')
    unit=len(rel)==6 and rel[:3]==('release','build','manus-windows-window-preview') and re.fullmatch(r'[0-9a-f]{16}',rel[3]) and rel[4]=='out'
    need((deps or unit) and re.fullmatch(r'manus_windows_window_preview-[0-9a-f]{16}\.exe',rel[-1]))
    exes=[physical(f,True) for f in m['filenames'] if isinstance(f,str) and f.lower().endswith('.exe')]
    need(len(exes)==1 and exes[0]==binary)
    err=plain(proof/'rust.err',True)
    need(err.stat().st_size<=16*1024*1024)
    raw=err.read_bytes()
    need(b'\0' not in raw and not any(line.strip().startswith(('Running ','running ','test ','test result:')) for line in raw.decode('utf-8','strict').splitlines()))
    native_owned_harness_pe(binary)
    return binary

# HELD exact diagnostic-only Cargo.lock inverse, to be called as part of
# the existing R2 verify_lock before accepting actual locked metadata.
# No Cargo invocation, file write or dependency source changes here.
def verify_stage_c_existing_sha2_lock_delta():
    rel='src-tauri/Cargo.lock'
    expected='bcc9c69c31d8d60c032c5385b4445d5bdbb970df'
    need(pins.get(rel)==expected)
    path=physical(str(repo/'src-tauri'/'Cargo.lock'),True)
    before=file_receipt(path)
    canonical_blob(path,expected,rel)
    raw=path.read_bytes()
    body=raw if blob(raw)==expected else raw.replace(b'\r\n',b'\n')
    need(len(body)==167521 and blob(body)==expected and hashlib.sha256(body).hexdigest()=='27b565e09b2b9770b41d0bc30a3ea50c8af95fad2236e1b8bcb22e4d9e2a13eb'
         and b'\r' not in body and b'\0' not in body and file_receipt(path)==before)
    old=b'[[package]]\nname = "manus-windows-window-preview"\nversion = "0.1.0"\ndependencies = [\n "png 0.17.16",\n "windows 0.62.2",\n "windows-capture",\n]\n\n'
    new=old.replace(b' "png 0.17.16",\n',b' "png 0.17.16",\n "sha2 0.10.9",\n')
    need(body.count(new)==1 and old not in body)
    prior=body.replace(new,old,1)
    need(len(prior)==167505 and blob(prior)=='617ecf545a0e3a9ffdf0eeefafeb50d0fcd2cb69')
    old_doc=tomllib.loads(prior.decode('utf-8','strict'))
    new_doc=tomllib.loads(body.decode('utf-8','strict'))
    old_rows=[p for p in old_doc['package'] if p['name']=='manus-windows-window-preview' and p['version']=='0.1.0' and p.get('source') is None]
    new_rows=[p for p in new_doc['package'] if p['name']=='manus-windows-window-preview' and p['version']=='0.1.0' and p.get('source') is None]
    need(len(old_rows)==len(new_rows)==1 and old_rows[0]['dependencies']==['png 0.17.16','windows 0.62.2','windows-capture']
         and new_rows[0]['dependencies']==['png 0.17.16','sha2 0.10.9','windows 0.62.2','windows-capture'])
    new_rows[0]['dependencies'].remove('sha2 0.10.9')
    need(old_doc==new_doc)


# HELD Stage C compile-only fragment. NOT FOR EXECUTION.
# Intended exact insertion in the separately sealed private source/lock checker.
# Existing R2 physical/need/file_receipt/canonical_blob/git and source_inventory
# functions remain required. This fragment has no entry point and does not
# import either GUI role, launch an executable under test, or load managed IL.
# Do not activate absent complete exact nonmerge source and review.
def managed_marker_pe(file):
    # Fixed x64 managed Windows-subsystem fixture EXE, PE/CLI and metadata proof only.
    import struct
    path=physical(str(file),True)
    size=path.stat().st_size
    need(64<=size<=16*1024*1024)
    with path.open('rb') as f:
        def read(off,n):
            need(type(off) is int and type(n) is int and 0<=off<=size and 0<=n<=4096 and off+n<=size)
            f.seek(off); data=f.read(n); need(len(data)==n); return data
        def u16(off): return struct.unpack('<H',read(off,2))[0]
        def u32(off): return struct.unpack('<I',read(off,4))[0]
        def u64(off): return struct.unpack('<Q',read(off,8))[0]
        need(read(0,2)==b'MZ')
        h=u32(0x3c)
        need(64<=h<=min(size-24,16*1024*1024) and read(h,4)==b'PE\0\0' and u16(h+4)==0x8664)
        n,optsize,chars=u16(h+6),u16(h+20),u16(h+22)
        opt=h+24
        need(1<=n<=96 and 112+15*8<=optsize<=1024 and u16(opt)==0x20b and not (chars&0x2000) and bool(chars&0x0002))
        need(u16(opt+68)==2 and u32(opt+108)>=15)
        section=opt+optsize
        need(section+n*40<=size)
        cli,clisize=u32(opt+112+14*8),u32(opt+116+14*8)
        need(cli!=0 and 72<=clisize<=4096)
        def rva_to_raw(rva,length):
            need(rva!=0 and 0<length<=size and rva+length<=0x100000000)
            matches=[]
            for i in range(n):
                pos=section+i*40
                va,rs,raw=u32(pos+12),u32(pos+16),u32(pos+20)
                if va<=rva and rva-va+length<=rs:
                    off=raw+rva-va
                    need(raw!=0 and off+length<=size); matches.append(off)
            need(len(matches)==1); return matches[0]
        ch=rva_to_raw(cli,72)
        need(72<=u32(ch)<=clisize)
        mrva,msize=u32(ch+8),u32(ch+12)
        flags,entry=u32(ch+16),u32(ch+20)
        # Exactly IL-only, no 32-bit-required/preferred or native entry.
        need(flags==1 and (entry&0xff000000)==0x06000000 and (entry&0xffffff)!=0)
        m=rva_to_raw(mrva,msize)
        need(msize>=24 and read(m,4)==b'BSJB')
        end=m+msize
        verlen=u32(m+12)
        need(0<verlen<=256 and m+16+((verlen+3)&~3)+4<=end)
        cursor=m+16+((verlen+3)&~3)
        need(u16(cursor)==0)
        streams=u16(cursor+2); cursor+=4
        need(1<=streams<=8)
        spans={}
        for _ in range(streams):
            need(cursor+9<=end)
            off,length=u32(cursor),u32(cursor+4)
            start=cursor+8
            name=b''
            for k in range(32):
                need(start+k<end)
                char=read(start+k,1)
                if char==b'\0': break
                name+=char
            else: need(False)
            need(name and name not in spans and name in (b'#~',b'#Strings',b'#US',b'#GUID',b'#Blob',b'#-'))
            need(0<length<=msize and off+length<=msize)
            spans[name]=(m+off,length)
            cursor=start+((len(name)+1+3)&~3)
            need(cursor<=end)
        bounds=sorted((a,a+b) for a,b in spans.values())
        need(all(a>=cursor and b<=end for a,b in bounds) and all(bounds[i][1]<=bounds[i+1][0] for i in range(len(bounds)-1)))
        need(b'#~' in spans and b'#-' not in spans)
        t,tsize=spans[b'#~']; need(tsize>=24)
        valid=u64(t+8)
        need(valid&(1<<6))
        tables=[i for i in range(64) if valid&(1<<i)]
        need(24+4*len(tables)<=tsize)
        methodRows=u32(t+24+4*tables.index(6))
        need(0<(entry&0xffffff)<=methodRows)
    return entry
def compile_fixed_marker_stage_c():
    global stage
    stage='fixed Microsoft C# compiler and reference-pack physical provenance'
    # Same fixed system compiler/reference paths and private actual source
    # preflight as R1. No alternate compiler, download or trust relaxation.
    system=os.environ.get('SystemRoot') or os.environ.get('SYSTEMROOT') or os.environ.get('WINDIR')
    program=os.environ.get('ProgramFiles(x86)') or os.environ.get('PROGRAMFILES(X86)')
    sysroot=physical(system)
    x86=physical(program)
    csc=physical(str(sysroot/'Microsoft.NET'/'Framework64'/'v4.0.30319'/'csc.exe'),True)
    ps=physical(str(sysroot/'System32'/'WindowsPowerShell'/'v1.0'/'powershell.exe'),True)
    refs=physical(str(x86/'Reference Assemblies'/'Microsoft'/'Framework'/'.NETFramework'/'v4.8'))
    names=('mscorlib.dll','System.dll','System.Core.dll','System.Drawing.dll','System.Windows.Forms.dll','Accessibility.dll')
    inputs=[physical(str(refs/name),True) for name in names]
    before=[file_receipt(p) for p in [csc,ps,*inputs]]
    source_paths=('tests/native-fixtures/owned_marker_target_a.cs','tests/native-fixtures/owned_marker_decoy_b.cs','tests/native-fixtures/owned_marker_stage_c.cs')
    expected_sources={'tests/native-fixtures/owned_marker_target_a.cs':'2a1b5c451f9587f48623b8f60da36eda8eb5f113',
                      'tests/native-fixtures/owned_marker_decoy_b.cs':'fe9fb258a1c02be8efb2e3c5d9e85754e11d58b2',
                      'tests/native-fixtures/owned_marker_stage_c.cs':'a3c61d822507c63f31219c9546a63a912972e605'}
    need(tuple(expected_sources)==source_paths and all(pins.get(rel)==value for rel,value in expected_sources.items()))
    srcs=[physical(str(repo.joinpath(*rel.split('/'))),True) for rel in source_paths]
    for src,rel in zip(srcs,source_paths): canonical_blob(src,pins[rel],rel)
    source_before=[file_receipt(src) for src in srcs]
    work=proof/'csharp'
    work.mkdir(mode=0o700)
    physical(str(work))
    script=physical(str(proof/'verify-csharp-trust.ps1'),True)
    need(0<script.stat().st_size<=16384 and hashlib.sha256(script.read_bytes()).hexdigest()=='82b2b0cd6af908f9a056f38e702f1ff081d2a8fc72d755482630ab16198e4a60')
    script_before=file_receipt(script)
    allowed={'parser.receipt','entry.receipt','scope.receipt','trust.receipt','refused.receipt','owned-marker-stage-c.exe'}
    def inventory():
        names=set()
        with os.scandir(work) as stream:
            for entry in stream:
                need(len(names)<len(allowed) and entry.name in allowed and entry.name not in names)
                path=physical(str(work/entry.name),True)
                need(path.is_relative_to(work))
                names.add(entry.name)
        return names
    def marker(name,value):
        if name not in inventory(): return False
        p=physical(str(work/name),True)
        expected=value.encode('ascii')+b'\n'
        return p.stat().st_size==len(expected) and p.read_bytes()==expected
    def bounded_log(name,max_bytes):
        p=physical(str(proof/name),True)
        # Output is never a success token. Only the exact private receipt
        # and actual exit code can pass; do not decode or print raw logs.
        need(p.stat().st_size<=max_bytes)
    def unchanged_inputs():
        need([file_receipt(p) for p in [csc,ps,*inputs]]==before)
        need(file_receipt(script)==script_before)
        for src,rel in zip(srcs,source_paths): canonical_blob(src,pins[rel],rel)
        need([file_receipt(src) for src in srcs]==source_before)

    def compiler_failure_receipt(rc):
        # Diagnostics are informative only. The original nonzero stage still
        # fails. Never emit a log, a path, a message or an arbitrary number.
        receipt={'status':'nonzero','exit_code':rc if type(rc) is int and 1<=rc<=255 else None,
                'diagnostic_state':'unavailable','codes':[]}
        try:
            unchanged_inputs()
            path=physical(str(proof/'compiler.log'),True)
            before=path.stat()
            ident=lambda s:(s.st_dev,s.st_ino,s.st_size,s.st_mtime_ns)
            if not 0<before.st_size<=65536: return receipt
            with path.open('rb') as stream:
                if ident(os.fstat(stream.fileno()))!=ident(before): return receipt
                raw=stream.read(65537)
                if ident(os.fstat(stream.fileno()))!=ident(before): return receipt
            if (len(raw)!=before.st_size or physical(str(path),True)!=path
                    or ident(path.stat())!=ident(before)): return receipt
            normalized=raw.replace(b'\r\n',b'\n')
            if b'\r' in normalized or b'\0' in normalized: return receipt
            lines=normalized.split(b'\n')
            if len(lines)>512 or any(len(line)>16384 for line in lines): return receipt
            # Accept only an anchored C# diagnostic header, optionally prefixed
            # by the exact known fixture path/name and bounded numeric location,
            # or the fixed compiler-level label. No substring scans of messages.
            labels=tuple(label.encode('ascii') for src in srcs for label in (str(src),str(src).replace('\\','/'),src.name))
            source_prefix=rb'(?:'+b'|'.join(re.escape(label) for label in labels)+rb')\([1-9][0-9]{0,3},[1-9][0-9]{0,3}\):[ \t]+'
            header=re.compile(rb'^(?:'+source_prefix+rb'|CSC[ \t]+:[ \t]+)?(?:error|warning)[ \t]+(CS[0-9]{4}):(?:[ \t]|$)',re.IGNORECASE)
            allowed=frozenset((
                b'CS0006',b'CS0012',b'CS0103',b'CS0108',b'CS0109',b'CS0114',b'CS0115',
                b'CS0117',b'CS0120',b'CS0122',b'CS0162',b'CS0168',b'CS0219',b'CS0246',
                b'CS0266',b'CS0414',b'CS0518',b'CS0618',b'CS0649',b'CS1001',b'CS1002',
                b'CS1003',b'CS1010',b'CS1026',b'CS1061',b'CS1501',b'CS1502',b'CS1503',
                b'CS1513',b'CS1514',b'CS1525',b'CS1617',b'CS1684',b'CS1685',b'CS1705',
                b'CS2001',b'CS2007',b'CS2008'))
            codes=set()
            rows=0
            unknown=False
            for line in lines:
                match=header.match(line)
                if match is None: continue
                rows+=1
                if rows>8:
                    receipt['diagnostic_state']='overflow'
                    return receipt
                code=match.group(1).upper()
                if code not in allowed:
                    unknown=True
                    continue
                codes.add(code)
            if codes:
                receipt['codes']=[code.decode('ascii') for code in sorted(codes)]
                receipt['diagnostic_state']='recognized-partial' if unknown else 'recognized-only'
            elif unknown:
                receipt['diagnostic_state']='unclassified'
            # Recognized-only describes only these matched headers, not an
            # exhaustive diagnosis. Unknown output remains unavailable.
        except Exception:
            return {'status':'nonzero','exit_code':receipt['exit_code'],
                    'diagnostic_state':'unavailable','codes':[]}
        return receipt

    need(not inventory())
    stage='fixed Windows PowerShell parser process or bounded receipt'
    parser_command="$ErrorActionPreference = 'Stop'; Set-StrictMode -Version Latest; function Need([bool]$Value) { if (-not $Value) { throw 'refused' } }; try { $work=(Get-Location).ProviderPath; Need ($env:MANUS_WGC_PARSE_RECEIPT -ceq (Join-Path $work 'parser.receipt')); Need ($env:MANUS_WGC_PARSE_SCRIPT -ceq (Join-Path (Split-Path -Parent $work) 'verify-csharp-trust.ps1')); $tokens=$null; $errors=$null; $null=[System.Management.Automation.Language.Parser]::ParseFile($env:MANUS_WGC_PARSE_SCRIPT,[ref]$tokens,[ref]$errors); $refused=($null -ne $errors -and $errors.Count -ne 0); $token='PARSER_OK'; if ($refused) { $token='PARSER_REFUSED' }; $bytes=[Text.Encoding]::ASCII.GetBytes($token+[char]10); $file=[IO.File]::Open($env:MANUS_WGC_PARSE_RECEIPT,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None); try { $file.Write($bytes,0,$bytes.Length); $file.Flush() } finally { $file.Dispose() }; if ($refused) { exit 2 }; exit 0 } catch { exit 5 }"
    parser_env=dict(os.environ)
    need('MANUS_WGC_PARSE_SCRIPT' not in parser_env and 'MANUS_WGC_PARSE_RECEIPT' not in parser_env)
    parser_env['MANUS_WGC_PARSE_SCRIPT']=str(script)
    parser_env['MANUS_WGC_PARSE_RECEIPT']=str(work/'parser.receipt')
    with (proof/'parser.log').open('xb') as log:
        parsed=subprocess.run([str(ps),'-NoLogo','-NoProfile','-NonInteractive','-Command',parser_command],
                              cwd=work,stdout=log,stderr=subprocess.STDOUT,env=parser_env,timeout=60)
    bounded_log('parser.log',16384)
    # This native parser has only parsed the exact .ps1 as AST; its fixed
    # command never evaluates, dot-sources or invokes that script.
    if parsed.returncode==2 and inventory()=={'parser.receipt'} and marker('parser.receipt','PARSER_REFUSED'):
        stage='fixed signed-reference trust script rejected by native PowerShell parser'
        need(False)
    need(parsed.returncode==0 and inventory()=={'parser.receipt'} and marker('parser.receipt','PARSER_OK'))
    unchanged_inputs()
    print('PASS: native PowerShell parser accepted exact fixed trust script; body not invoked by parser.')

    stage='fixed trust script process or bounded pre-entry receipt'
    with (proof/'trust.log').open('xb') as log:
        # Ordinary -File with no change to execution policy, no script
        # bypass, no Add-Type and no compiler invocation in this wrapper.
        trusted=subprocess.run([str(ps),'-NoLogo','-NoProfile','-NonInteractive','-File',str(script),
                                str(csc),str(refs),str(srcs[0]),str(srcs[1]),str(srcs[2]),str(work)],
                               cwd=work,stdout=log,stderr=subprocess.STDOUT,timeout=60)
    bounded_log('trust.log',16384)
    names=inventory()
    need(marker('parser.receipt','PARSER_OK'))
    if not marker('entry.receipt','TRUST_WRAPPER_ENTERED'):
        stage='fixed trust script pre-entry typed receipt absent or invalid; no compiler'
        need(False)
    stage='fixed trust wrapper typed scope or provenance receipt'
    if trusted.returncode==3 and names=={'parser.receipt','entry.receipt','refused.receipt'} and marker('refused.receipt','TRUST_SCOPE_REFUSED'):
        stage='fixed C# scope refused before compiler'
        need(False)
    if trusted.returncode==4 and names=={'parser.receipt','entry.receipt','scope.receipt','refused.receipt'} and marker('scope.receipt','TRUST_SCOPE_OK') and marker('refused.receipt','TRUST_PROVENANCE_REFUSED'):
        stage='fixed C# compiler/reference Authenticode provenance refused before compiler'
        need(False)
    need(trusted.returncode==0 and names=={'parser.receipt','entry.receipt','scope.receipt','trust.receipt'} and marker('scope.receipt','TRUST_SCOPE_OK') and marker('trust.receipt','TRUST_PROVENANCE_OK'))
    unchanged_inputs()
    print('PASS: exact fixed compiler and reference signatures verified; compiler not yet invoked.')

    stage='direct fixed absolute C# compiler process'
    output=work/'owned-marker-stage-c.exe'
    need(not output.exists())
    # Same proven signed compiler and six references; fixed A/B/role only.
    # Explicit fixed marker managed entry; no compiled fixture or Rust invocation.
    args=[str(csc),'/noconfig','/nostdlib+','/target:winexe','/platform:x64','/main:Manus.OwnedMarkerDiagnostic.FixedMarkerStageC','/optimize+','/warnaserror+','/out:'+str(output)]
    args+=['/reference:'+str(ref) for ref in inputs]
    args.extend(str(src) for src in srcs)
    with (proof/'compiler.log').open('xb') as log:
        result=subprocess.run(args,cwd=work,stdout=log,stderr=subprocess.STDOUT,timeout=120)
    bounded_log('compiler.log',1024*1024)
    if result.returncode!=0:
        stage='actual direct fixed C# compiler returned nonzero'
        print('C# compiler failure receipt: '+json.dumps(compiler_failure_receipt(result.returncode),sort_keys=True,separators=(',',':')),flush=True)
        need(False)
    stage='fixed C# marker Windows-subsystem PE and managed entry proof'
    need(inventory()=={'parser.receipt','entry.receipt','scope.receipt','trust.receipt','owned-marker-stage-c.exe'})
    need(marker('parser.receipt','PARSER_OK') and marker('entry.receipt','TRUST_WRAPPER_ENTERED') and marker('scope.receipt','TRUST_SCOPE_OK') and marker('trust.receipt','TRUST_PROVENANCE_OK'))
    unchanged_inputs()
    physical(str(output),True)
    entry=managed_marker_pe(output)
    exact_output=file_receipt(output)
    need(file_receipt(output)==exact_output)
    unchanged_inputs()
    return output,exact_output,entry,work,sysroot,unchanged_inputs,inventory


# HELD fixed Stage C support-source preparation, private ACL invocation and
# exact module-source staging. NOT FOR EXECUTION. Integrate only in the
# independently reviewed private compile-only checker; no GUI module imported.
# All functions below are definitions, no entry point or arbitrary code path.

def stage_c_support_source_seals():
    # (repo path, Git blob, canonical bytes, raw SHA-256, private name or None)
    return (
      ('tests/native-fixtures/owned_stage_c_trust.ps1',
       '366cc5d9b6ae884c93ab516765b503b5ba5c5d94',3783,
       '82b2b0cd6af908f9a056f38e702f1ff081d2a8fc72d755482630ab16198e4a60',
       'verify-csharp-trust.ps1'),
      ('tests/native-fixtures/owned_stage_c_root_acl.ps1',
       '40ea4decc483c09b1c05a486624712ac1cea6583',5883,
       '73416133d45f95077556d2e4b9de9e2a46117f610d55fa26689089fc604da9b2',
       'verify-owned-root-acl.ps1'),
      ('tests/native-fixtures/owned_stage_c_wire.py',
       '29ff499c5faff6fdb9b7cc0e8b812b0c29cf7251',7817,
       '15a54151797c3b10e60c150c9a10a906d5fee2a64403c57e4cde2b7f0a7a2f74',
       'role_modules/owned_stage_c_wire.py'),
      ('tests/native-fixtures/owned_stage_c_host.py',
       'a04c5b5af6c7f7b5af5cf1c41cecd93f3afd5f6c',35789,
       '677505aeab589f80813e879377547c7c3e29894b983948aac161e41eacfb78fe',
       'role_modules/owned_stage_c_host.py'),
      ('tests/native-fixtures/owned_stage_c_outer_wire.py',
       'e1bf0920f59a365784d71358769a7a41f0475b93',6666,
       '7c8ff9b1476783e7b931bd16614bc02c790aa3c8bb00ce3c95791fa8d680c4e0',
       'role_modules/owned_stage_c_outer_wire.py'),
      ('tests/native-fixtures/owned_stage_c_outer_supervisor.py',
       'ff6b2bb7cbb37587d1c7aa3ffab4b0a2f1741edb',36279,
       'a7101c1710ec7496f942949d19e7495dc3c6468da45190f77733e44c72c604ca',
       'role_modules/owned_stage_c_outer_supervisor.py'),
      ('tests/native-fixtures/owned_stage_c_outer_child.py',
       'c1e14140ae341849b4fec4bfd78f94de59e16852',8783,
       '5a88fc27c873e01c34cf01e39737d7b4c4a77c910565eace6dca45b1305ddcea',
       'role_modules/owned_stage_c_outer_child.py'),
      ('tests/native-fixtures/owned_stage_c_wire_cases.py',
       '5e47ca06ddf005ea9e53245565bda7bd1c3ea3b2',5095,
       '915d416537da703a5e5235d5c3dc74ceb04ac7b57e5d3391497b9c5108b7effe',
       None),
    )

def fixed_stage_c_support_bytes(row):
    # Only exact rows from the fixed function above are accepted. Canonical
    # LF checkout normalization is the same existing verified Git transform.
    need(row in stage_c_support_source_seals())
    rel,expected,length,sha,_=row
    need(pins.get(rel)==expected)
    src=physical(str(repo.joinpath(*rel.split('/'))),True)
    before=file_receipt(src)
    need(0<before['identity'][2]<=65536)
    canonical_blob(src,expected,rel,max_bytes=65536)
    raw=src.read_bytes()
    body=raw if blob(raw)==expected else raw.replace(b'\r\n',b'\n')
    need(len(body)==length and blob(body)==expected and hashlib.sha256(body).hexdigest()==sha and
         b'\r' not in body and b'\0' not in body and file_receipt(src)==before)
    return body,before

def stage_fixed_stage_c_support_sources():
    # Preconditions: source_inventory('rust') and exact no-run checkout.
    # Executable role sources are parsed only in the compile-only gate.
    import ast
    need(physical(str(proof)).parent==physical(str(Path(os.environ['RUNNER_TEMP'])))
         and re.fullmatch(r'wgc-stage-c-role-compile\.[A-Za-z0-9]+',proof.name))
    absent(proof/'role_modules')
    (proof/'role_modules').mkdir(mode=0o700)
    need(physical(str(proof/'role_modules'))==proof/'role_modules')
    result={}
    for row in stage_c_support_source_seals():
        rel,expected,length,sha,name=row
        body,before=fixed_stage_c_support_bytes(row)
        if rel.endswith('.py'):
            parsed=ast.parse(body,filename=Path(rel).name,mode='exec')
            need(isinstance(parsed,ast.Module))
        if name is None:
            # Pure wire-case source is intentionally NEVER imported or run.
            result[rel]=(before,None)
            continue
        target=proof.joinpath(*name.split('/'))
        absent(target)
        with target.open('xb') as stream:
            need(stream.write(body)==length)
            stream.flush(); os.fsync(stream.fileno())
        staged=file_receipt(target)
        need(staged['identity'][2]==length and staged['sha256']==sha)
        result[rel]=(before,staged)
    need(sorted(p.name for p in (proof/'role_modules').iterdir())==
         ['owned_stage_c_host.py','owned_stage_c_outer_child.py','owned_stage_c_outer_supervisor.py','owned_stage_c_outer_wire.py','owned_stage_c_wire.py'])
    return result

def verify_fixed_stage_c_support_sources(seals):
    need(type(seals) is dict and set(seals)=={row[0] for row in stage_c_support_source_seals()})
    for row in stage_c_support_source_seals():
        rel,_,_,_,name=row
        _,before=fixed_stage_c_support_bytes(row)
        staged=None if name is None else file_receipt(proof.joinpath(*name.split('/')))
        need(seals[rel]==(before,staged))
    need(physical(str(proof/'role_modules'))==proof/'role_modules'
         and sorted(p.name for p in (proof/'role_modules').iterdir())==
         ['owned_stage_c_host.py','owned_stage_c_outer_child.py','owned_stage_c_outer_supervisor.py','owned_stage_c_outer_wire.py','owned_stage_c_wire.py'])

def fixed_stage_c_acl_script():
    # Exact absolute system PowerShell and fixed staged script, never arbitrary
    # command, script path or policy bypass.
    ps=physical(str(physical(os.environ['SystemRoot'])/'System32'/'WindowsPowerShell'/'v1.0'/'powershell.exe'),True)
    script=physical(str(proof/'verify-owned-root-acl.ps1'),True)
    identity=file_receipt(script)
    need(identity['identity'][2]==5883 and identity['sha256']=='73416133d45f95077556d2e4b9de9e2a46117f610d55fa26689089fc604da9b2')
    return ps,script,file_receipt(ps),identity

def parse_fixed_stage_c_acl_script():
    global stage
    stage='fixed private-root ACL script native parser'
    ps,script,ps_before,script_before=fixed_stage_c_acl_script()
    command="$ErrorActionPreference = 'Stop'; Set-StrictMode -Version Latest; try { $work=(Get-Location).ProviderPath; $path=Join-Path $work 'verify-owned-root-acl.ps1'; $tokens=$null; $errors=$null; $null=[System.Management.Automation.Language.Parser]::ParseFile($path,[ref]$tokens,[ref]$errors); if ($null -ne $errors -and $errors.Count -ne 0) { exit 2 }; $bytes=[Text.Encoding]::ASCII.GetBytes('ACL_PARSER_OK'+[char]10); $f=[IO.File]::Open((Join-Path $work 'acl-parser.receipt'),[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None); try { $f.Write($bytes,0,$bytes.Length); $f.Flush() } finally { $f.Dispose() }; exit 0 } catch { exit 5 }"
    absent(proof/'acl-parser.receipt')
    with (proof/'acl-parser.log').open('xb') as log:
        result=subprocess.run([str(ps),'-NoLogo','-NoProfile','-NonInteractive','-Command',command],
                              cwd=proof,stdout=log,stderr=subprocess.STDOUT,timeout=60)
    need(physical(str(proof/'acl-parser.log'),True).stat().st_size<=16384 and
         result.returncode==0 and file_receipt(ps)==ps_before and file_receipt(script)==script_before)
    receipt=physical(str(proof/'acl-parser.receipt'),True)
    need(receipt.stat().st_size==14 and receipt.read_bytes()==b'ACL_PARSER_OK\n')

def run_fixed_stage_c_acl(phase):
    global stage
    # Only literal calls from this fixed checker. Non-run gate invokes seal
    # only on the new empty fixed root and check after the two exact copies.
    # In this actual-only gate, post is invoked only by the trusted parent
    # after the retained outer checker and all three originals have closed.
    slots={'seal':('owned-root-acl-seal.receipt',b'OWNED_ROOT_ACL_SEALED\n'),
           'check':('owned-root-acl-check.receipt',b'OWNED_ROOT_ACL_CHECKED\n'),
           'post':('owned-root-acl-post.receipt',b'OWNED_ROOT_ACL_POST\n')}
    need(phase in slots)
    stage={'seal':'fixed empty private fixture-root DACL seal',
           'check':'two fixed image DACL and protected root check',
           'post':'post-role fixed private root DACL check'}[phase]
    ps,script,ps_before,script_before=fixed_stage_c_acl_script()
    parser=physical(str(proof/'acl-parser.receipt'),True)
    need(parser.stat().st_size==14 and parser.read_bytes()==b'ACL_PARSER_OK\n')
    root=physical(str(owned_root))
    need(root.parent==physical(str(Path(os.environ['RUNNER_TEMP']))) and
         re.fullmatch(r'wgc-stage-c-owned\.[A-Za-z0-9]+',root.name))
    if phase=='seal':
        need(not any(root.iterdir()))
    else:
        seal=physical(str(proof/'owned-root-acl-seal.receipt'),True)
        token=slots['seal'][1]
        need(seal.stat().st_size==len(token) and seal.read_bytes()==token)
        need(sorted(p.name for p in root.iterdir())==['owned-marker-stage-c.exe','owned-stagec-rust.exe'])
        if phase=='post':
            check=physical(str(proof/'owned-root-acl-check.receipt'),True); token=slots['check'][1]
            need(check.stat().st_size==len(token) and check.read_bytes()==token)
    name,token=slots[phase]; receipt=proof/name
    absent(receipt)
    log_path=proof/('owned-root-acl-'+phase+'.log')
    with log_path.open('xb') as log:
        result=subprocess.run([str(ps),'-NoLogo','-NoProfile','-NonInteractive','-File',str(script),str(root),phase],
                              cwd=proof,stdout=log,stderr=subprocess.STDOUT,timeout=60)
    need(physical(str(log_path),True).stat().st_size<=16384 and result.returncode==0
         and file_receipt(ps)==ps_before and file_receipt(script)==script_before)
    p=physical(str(receipt),True)
    need(p.stat().st_size==len(token) and p.read_bytes()==token)


# HELD Stage C native image staging fragment. NOT FOR EXECUTION.
# Insert only in an independently sealed compile-only private checker with
# exact R2 source inventory, locked graph, no-run compiler output and helpers.
# No entry point, GUI import, process creation, test registration/run or input.
# The future actual host must freshly compile and repeat these checks; no files
# are distributed or reused from an artifact-less compile-only job.

def native_owned_harness_pe(file):
    # Exact x64 PE32+ native executable with Windows GUI subsystem (2).
    # A real compiler output with console subsystem is a refusal, never patch
    # its header, change linker arguments externally or use RUSTFLAGS.
    import struct
    path=physical(str(file),True)
    size=path.stat().st_size
    need(64<=size<=512*1024*1024)
    with path.open('rb') as f:
        def read(off,n):
            need(type(off) is int and type(n) is int and 0<=off<=size and 0<=n<=4096 and off+n<=size)
            f.seek(off); data=f.read(n); need(len(data)==n); return data
        def u16(off): return struct.unpack('<H',read(off,2))[0]
        def u32(off): return struct.unpack('<I',read(off,4))[0]
        need(read(0,2)==b'MZ')
        h=u32(0x3c)
        need(64<=h<=min(size-24,16*1024*1024) and read(h,4)==b'PE\0\0' and u16(h+4)==0x8664)
        n,optsize,chars=u16(h+6),u16(h+20),u16(h+22)
        opt=h+24
        need(1<=n<=96 and 112+15*8<=optsize<=1024 and u16(opt)==0x20b
             and not(chars&0x2000) and bool(chars&0x0002) and u16(opt+68)==2)
        dirs=u32(opt+108); cli=u32(opt+112+14*8); clisize=u32(opt+116+14*8)
        need(15<=dirs<=16 and 112+dirs*8<=optsize and cli==0 and clisize==0)
        entry=u32(opt+16); section=opt+optsize
        need(entry!=0 and section+n*40<=size)
        mapped=[]
        for i in range(n):
            pos=section+i*40
            va,rs,raw,flags=u32(pos+12),u32(pos+16),u32(pos+20),u32(pos+36)
            if rs:
                need(raw!=0 and raw+rs<=size and va+rs<=0x100000000)
            if va<=entry and entry-va<rs:
                need(bool(flags&0x20000000) and bool(flags&0x20))
                mapped.append(raw+entry-va)
        need(len(mapped)==1 and 0<mapped[0]<size)
    # No DLL load, process invocation, symbol enumeration or test listing.
    return entry

def stage_fixed_stage_c_images(marker_result):
    # This is an internal link from the fixed compiler invocation in this
    # checker, not a callable path/EXE selector. owned_root was created by the
    # exact bootstrap under the ephemeral hosted runner temporary directory.
    # Its ACL must have been sealed separately before writing a single file.
    import ctypes as C
    from ctypes import wintypes as W
    import time
    need(os.name=='nt'
         and os.environ.get('RUNNER_ENVIRONMENT')=='github-hosted'
         and os.environ.get('RUNNER_OS')=='Windows'
         and os.environ.get('GITHUB_EVENT_NAME')=='pull_request'
         and os.environ.get('GITHUB_REPOSITORY')=='muxby/manus-ai-agent')
    need(C.sizeof(C.c_void_p)==8 and C.sizeof(C.c_wchar)==2
         and C.sizeof(W.DWORD)==4 and C.sizeof(W.BOOL)==4)
    temp=physical(str(Path(os.environ['RUNNER_TEMP'])))
    root=physical(str(owned_root))
    need(root.parent==temp and root!=proof and
         re.fullmatch(r'wgc-stage-c-owned\.[A-Za-z0-9]+',root.name))
    need(not any(root.iterdir()))
    acl=physical(str(proof/'owned-root-acl-seal.receipt'),True)
    seal_token=b'OWNED_ROOT_ACL_SEALED\n'
    need(acl.stat().st_size==len(seal_token) and acl.read_bytes()==seal_token)
    config_gate(); source_inventory('rust'); metadata()
    marker,marker_receipt,marker_entry,work,_,marker_unchanged,marker_inventory=marker_result
    need(physical(str(work))==proof/'csharp' and
         marker==physical(str(work/'owned-marker-stage-c.exe'),True))
    need(marker_inventory()=={'parser.receipt','entry.receipt','scope.receipt','trust.receipt','owned-marker-stage-c.exe'})
    marker_unchanged()
    need(managed_marker_pe(marker)==marker_entry and file_receipt(marker)==marker_receipt)
    # R2 exact no-run Cargo JSON parser resolves one fresh compiler-produced
    # candidate only, with exact package ID, test profile and path.
    rust=inspect_harness()
    need(rust==physical(str(rust),True) and rust.is_relative_to(target_root))
    rust_entry=native_owned_harness_pe(rust)
    rust_receipt=file_receipt(rust)
    need(read_json(proof/'rust-harness-identity.json',16384)==rust_receipt)
    kernel=C.WinDLL('kernel32.dll',use_last_error=True,winmode=0x00000800)
    HANDLE=W.HANDLE; DWORD=W.DWORD; BOOL=W.BOOL; PVOID=C.c_void_p
    class FT(C.Structure):
        _fields_=[('low',DWORD),('high',DWORD)]
    class FileInfo(C.Structure):
        _fields_=[('attributes',DWORD),('creation',FT),('access',FT),('write',FT),
                  ('volume',DWORD),('size_high',DWORD),('size_low',DWORD),
                  ('links',DWORD),('index_high',DWORD),('index_low',DWORD)]
    need(C.sizeof(FT)==8 and C.sizeof(FileInfo)==52 and
         tuple(getattr(FileInfo,k).offset for k,_ in FileInfo._fields_)==(0,4,12,20,28,32,36,40,44,48))
    def bind(name,rest,args):
        fn=getattr(kernel,name); fn.restype=rest; fn.argtypes=args; return fn
    create_file=bind('CreateFileW',HANDLE,[W.LPCWSTR,DWORD,DWORD,PVOID,DWORD,DWORD,HANDLE])
    file_info=bind('GetFileInformationByHandle',BOOL,[HANDLE,C.POINTER(FileInfo)])
    file_type=bind('GetFileType',DWORD,[HANDLE])
    handle_info=bind('GetHandleInformation',BOOL,[HANDLE,C.POINTER(DWORD)])
    final_path=bind('GetFinalPathNameByHandleW',DWORD,[HANDLE,W.LPWSTR,DWORD,DWORD])
    read_file=bind('ReadFile',BOOL,[HANDLE,PVOID,DWORD,C.POINTER(DWORD),PVOID])
    write_file=bind('WriteFile',BOOL,[HANDLE,PVOID,DWORD,C.POINTER(DWORD),PVOID])
    file_pointer=bind('SetFilePointerEx',BOOL,[HANDLE,C.c_int64,C.POINTER(C.c_int64),DWORD])
    flush_file=bind('FlushFileBuffers',BOOL,[HANDLE])
    close_handle=bind('CloseHandle',BOOL,[HANDLE])
    owned=[]
    deadline=time.monotonic()+30.0
    def check_time():
        need(time.monotonic()<deadline)
    def acquire(path,sink):
        check_time()
        # Both source paths and target names come only from the fixed pair
        # below. OPEN_REPARSE_POINT makes a changed final leaf fail identity.
        h=create_file(str(path),0xc0000000 if sink else 0x80000000,
                      0 if sink else 1,None,1 if sink else 3,0x00200080,None)
        need(type(h) is int and 0<h<2**63)
        owned.append(h)
        return h
    def release(h):
        need(h in owned)
        # Exactly once even if the kernel refuses the close: fail closed.
        owned.remove(h)
        need(bool(close_handle(h)))
    def identity(h,path):
        check_time()
        f=FileInfo(); flags=DWORD(); name=C.create_unicode_buffer(32768)
        n=final_path(h,name,len(name),0)
        need(file_type(h)==1 and handle_info(h,C.byref(flags)) and not(flags.value&1)
             and file_info(h,C.byref(f)) and not(f.attributes&(0x400|0x10)) and f.links>0
             and 0<n<len(name) and n==len(name.value) and name.value.startswith('\\\\?\\')
             and os.path.normcase(name.value[4:])==os.path.normcase(str(path))
             and physical(str(path.parent))==path.parent)
        i=(f.volume,(f.index_high<<32)|f.index_low,(f.size_high<<32)|f.size_low,
           (f.creation.high<<32)|f.creation.low,(f.write.high<<32)|f.write.low,f.links)
        need(i[1]!=0)
        return i
    def stream(h,length,sink=None):
        check_time()
        pos=C.c_int64()
        need(file_pointer(h,0,C.byref(pos),0) and pos.value==0)
        used=0; digest=hashlib.sha256()
        while used<length:
            check_time()
            maximum=min(1024*1024,length-used); buf=C.create_string_buffer(maximum); n=DWORD()
            need(read_file(h,buf,maximum,C.byref(n),None) and 0<n.value<=maximum)
            digest.update(buf.raw[:n.value]); used+=n.value
            if sink is not None:
                written=DWORD()
                need(write_file(sink,buf,n.value,C.byref(written),None) and written.value==n.value)
            C.memset(buf,0,maximum)
        extra=C.create_string_buffer(1); n=DWORD()
        need(read_file(h,extra,1,C.byref(n),None) and n.value==0
             and used==length)
        check_time()
        return digest.hexdigest()
    def copy_one(source,expected,destination,cap):
        need(type(expected) is dict and expected['path']==str(source)
             and len(expected['identity'])==4 and 0<expected['identity'][2]<=cap
             and re.fullmatch(r'[0-9a-f]{64}',expected['sha256'])
             and file_receipt(source)==expected)
        size=expected['identity'][2]
        need(destination.parent==root and destination.name in ('owned-marker-stage-c.exe','owned-stagec-rust.exe'))
        absent(destination)
        sh=acquire(source,False)
        before=identity(sh,source)
        need(before[2]==size)
        dh=acquire(destination,True)
        fresh=identity(dh,destination)
        need(fresh[2]==0 and fresh[5]==1 and fresh[:2]!=before[:2])
        need(stream(sh,size,dh)==expected['sha256'] and flush_file(dh)
             and identity(sh,source)==before)
        # Re-read completed bytes while the destination is still exclusively
        # held read/write. Flush before taking the stable receipt after close.
        need(stream(dh,size)==expected['sha256'])
        written=identity(dh,destination)
        need(written[:2]==fresh[:2] and written[2]==size and written[5]==1)
        release(dh)
        # Reopen the fixed copy read-only, no write/delete sharing. Its last
        # write time may become final when the original writer closes.
        dh=acquire(destination,False)
        sealed=identity(dh,destination)
        need(sealed[:4]==written[:4] and sealed[5]==1 and stream(dh,size)==expected['sha256']
             and identity(dh,destination)==sealed and identity(sh,source)==before
             and file_receipt(source)==expected)
        release(dh); release(sh)
        result=file_receipt(destination)
        need(result['identity'][2]==size and result['sha256']==expected['sha256'])
        return result
    try:
        marker_staged=copy_one(marker,marker_receipt,root/'owned-marker-stage-c.exe',16*1024*1024)
        rust_staged=copy_one(rust,rust_receipt,root/'owned-stagec-rust.exe',512*1024*1024)
        need(not owned and sorted(p.name for p in root.iterdir())==['owned-marker-stage-c.exe','owned-stagec-rust.exe'])
        need(managed_marker_pe(root/'owned-marker-stage-c.exe')==marker_entry
             and native_owned_harness_pe(root/'owned-stagec-rust.exe')==rust_entry)
        need(file_receipt(root/'owned-marker-stage-c.exe')==marker_staged and
             file_receipt(root/'owned-stagec-rust.exe')==rust_staged)
        marker_unchanged(); config_gate(); source_inventory('rust'); metadata()
        need(file_receipt(marker)==marker_receipt and file_receipt(inspect_harness())==rust_receipt)
        check_time()
    finally:
        failed_close=False
        for h in reversed(owned):
            try:
                if not close_handle(h): failed_close=True
            except Exception: failed_close=True
        owned.clear()
        need(not failed_close)
    # Exact private in-process receipts, not artifact/public trace. A later
    # role runner still has to independently lock, verify and own both copies.
    return marker_staged,rust_staged



def exact_marker_compile_current_receipts():
    # Same fixed signed compiler/reference inputs, private C# trust receipt
    # files and literal three marker source bodies. This is a recheck after
    # the actual signed trust wrapper, not a substitute for it.
    system=physical(os.environ.get('SystemRoot') or os.environ.get('SYSTEMROOT') or os.environ.get('WINDIR'))
    program=physical(os.environ.get('ProgramFiles(x86)') or os.environ.get('PROGRAMFILES(X86)'))
    refs=physical(str(program/'Reference Assemblies'/'Microsoft'/'Framework'/'.NETFramework'/'v4.8'))
    fixed=[system/'Microsoft.NET'/'Framework64'/'v4.0.30319'/'csc.exe',
           system/'System32'/'WindowsPowerShell'/'v1.0'/'powershell.exe']
    fixed.extend(refs/name for name in ('mscorlib.dll','System.dll','System.Core.dll','System.Drawing.dll','System.Windows.Forms.dll','Accessibility.dll'))
    fixed.extend(repo/'tests'/'native-fixtures'/name for name in ('owned_marker_target_a.cs','owned_marker_decoy_b.cs','owned_marker_stage_c.cs'))
    fixed.append(proof/'verify-csharp-trust.ps1')
    work=physical(str(proof/'csharp'))
    tokens={'parser.receipt':b'PARSER_OK\n','entry.receipt':b'TRUST_WRAPPER_ENTERED\n',
            'scope.receipt':b'TRUST_SCOPE_OK\n','trust.receipt':b'TRUST_PROVENANCE_OK\n'}
    need(sorted(p.name for p in work.iterdir())==sorted(set(tokens)|{'owned-marker-stage-c.exe'}))
    for name,token in tokens.items():
        p=physical(str(work/name),True)
        need(p.stat().st_size==len(token) and p.read_bytes()==token)
        fixed.append(p)
    return [file_receipt(p) for p in fixed]

def verify_current_owned_root_copies(marker_staged,rust_staged,marker_entry,rust_entry):
    # No launch, PE inspection by bytes only.
    need(physical(str(owned_root))==owned_root and sorted(p.name for p in owned_root.iterdir())==['owned-marker-stage-c.exe','owned-stagec-rust.exe'])
    copied_marker=physical(str(owned_root/'owned-marker-stage-c.exe'),True)
    copied_rust=physical(str(owned_root/'owned-stagec-rust.exe'),True)
    need(file_receipt(copied_marker)==marker_staged and file_receipt(copied_rust)==rust_staged
         and managed_marker_pe(copied_marker)==marker_entry and native_owned_harness_pe(copied_rust)==rust_entry)

def compile_fixed_roles_only():
    global stage
    stage='current strict source, private support copies and no-run Rust artifact'
    metadata();binary=inspect_harness()
    rust_original=file_receipt(binary)
    rust_entry=native_owned_harness_pe(binary)
    need(read_json(proof/'rust-harness-identity.json',16384)==rust_original)
    support=stage_fixed_stage_c_support_sources()
    parse_fixed_stage_c_acl_script()
    run_fixed_stage_c_acl('seal')
    # Actual fixed signed-reference C# compilation, NOT a fixture launch.
    marker_result=compile_fixed_marker_stage_c()
    original,marker_original,marker_entry,_,_,unchanged,inventory=marker_result
    marker_inputs=exact_marker_compile_current_receipts()
    unchanged()
    stage='strict fixed private copied compiler images (no executable run)'
    marker_staged,rust_staged=stage_fixed_stage_c_images(marker_result)
    verify_current_owned_root_copies(marker_staged,rust_staged,marker_entry,rust_entry)
    run_fixed_stage_c_acl('check')
    verify_fixed_stage_c_support_sources(support)
    config_gate();source_inventory('rust');metadata()
    unchanged()
    need(exact_marker_compile_current_receipts()==marker_inputs and file_receipt(original)==marker_original
         and file_receipt(inspect_harness())==rust_original)
    verify_current_owned_root_copies(marker_staged,rust_staged,marker_entry,rust_entry)
    receipt={'support':support,'marker_inputs':marker_inputs,
             'marker_original':marker_original,'rust_original':rust_original,
             'marker_entry':marker_entry,'rust_entry':rust_entry,
             'marker_staged':marker_staged,'rust_staged':rust_staged}
    with (proof/'role-compile-seal.json').open('x',encoding='utf-8') as f:
        json.dump(receipt,f,sort_keys=True)
    print('PASS: fixed signed-reference x64 IL-only marker WinExe and exact fresh native GUI-subsystem Rust test image compiled and privately copied; no executable under test loaded or launched.')

# Failure-only closed Rust compiler JSON classifier. This is diagnostics from
# an already nonzero exact cargo --no-run invocation, never acceptance,
# source correction, retry or test execution. It does not read rust.err or
# print compiler text, package/path names, source spans or rendered messages.
def classify_fixed_rust_compile_failure(rc,meta):
    need(type(rc) is int and 1<=rc<=255)
    empty=lambda state: {
        'exit_class':'cargo101' if rc==101 else 'other_nonzero',
        'json_state':state,'build_finished':'absent',
        'preview_errors':0,'registry_errors':0,'unknown_errors':0,'codes':[]}
    report=empty('unavailable')
    # Exact package graph has already been verified by metadata()/verify_lock.
    # Bucket internal package IDs only; never retain/print them in receipt.
    registry='registry+https://github.com/rust-lang/crates.io-index'
    preview_id=preview['id']
    registry_ids={p['id'] for p in meta['packages'] if p.get('source')==registry}
    need(isinstance(preview_id,str) and 0<len(preview_id)<=2048
         and preview_id not in registry_ids and len(registry_ids)<=4096
         and all(isinstance(p,str) and 0<len(p)<=2048 for p in registry_ids))
    known=frozenset((
        'E0034','E0053','E0061','E0106','E0107','E0133','E0271','E0277',
        'E0282','E0283','E0308','E0310','E0382','E0412','E0425','E0432',
        'E0433','E0502','E0515','E0521','E0596','E0597','E0599','E0603',
        'E0605','E0609','E0616','E0624','E0631','E0658','E0716'))
    # Entire private failure JSON read is stable and bounded; no arbitrary
    # file, symlink/reparse, split output or raw text leaves this function.
    cap=16*1024*1024
    try:
        path=physical(str(proof/'rust.jsonl'),True)
        before=path.stat()
        ident=lambda s:(s.st_dev,s.st_ino,s.st_size,s.st_mtime_ns)
        if before.st_size>cap:return empty('overflow')
        with path.open('rb') as stream:
            if ident(os.fstat(stream.fileno()))!=ident(before):return report
            raw=stream.read(cap+1)
            if ident(os.fstat(stream.fileno()))!=ident(before):return report
        if (len(raw)!=before.st_size or len(raw)>cap or physical(str(path),True)!=path
                or ident(path.stat())!=ident(before)):return report
        if not raw:return empty('empty')
        normalized=raw.replace(b'\r\n',b'\n')
        if b'\r' in normalized or b'\0' in normalized:return empty('malformed')
        lines=normalized.split(b'\n')
        if lines and lines[-1]==b'':lines.pop()
        if len(lines)>50000 or any(len(line)>1024*1024 for line in lines):return empty('overflow')
        if not lines or any(not line for line in lines):return empty('malformed')
        counts={'preview':0,'registry':0,'unknown':0};pairs_seen=set();finished=[]
        overflow=False
        for line in lines:
            try:obj=decode(line.decode('utf-8','strict'))
            except Exception:return empty('malformed')
            if type(obj) is not dict or not isinstance(obj.get('reason'),str):return empty('malformed')
            reason=obj['reason']
            if reason=='build-finished':
                success=obj.get('success')
                if type(success) is not bool or finished:return empty('inconsistent')
                finished.append(success)
            elif reason=='compiler-message':
                msg=obj.get('message')
                if type(msg) is not dict or not isinstance(msg.get('level'),str):return empty('malformed')
                if msg['level']!='error':continue
                package_id=obj.get('package_id')
                bucket='unknown'
                if isinstance(package_id,str) and 0<len(package_id)<=2048:
                    if package_id==preview_id:bucket='preview'
                    elif package_id in registry_ids:bucket='registry'
                counts[bucket]+=1
                if counts[bucket]>64:
                    counts[bucket]=64;overflow=True
                code=msg.get('code')
                if code is None:closed='uncoded'
                elif type(code) is dict and isinstance(code.get('code'),str):
                    closed=code['code'] if code['code'] in known else 'other'
                else:return empty('malformed')
                # Fixed three buckets and 31 known E codes + two sentinels;
                # never print arbitrary compiler strings even if code-shaped.
                pairs_seen.add((bucket,closed))
        if finished==[True]:
            inconsistent=empty('inconsistent')
            inconsistent['build_finished']='conflicting'
            return inconsistent
        if len(pairs_seen)>16:overflow=True
        state='overflow' if overflow else 'valid'
        report={'exit_class':report['exit_class'],'json_state':state,
                'build_finished':'failed' if finished==[False] else 'absent',
                'preview_errors':counts['preview'],'registry_errors':counts['registry'],
                'unknown_errors':counts['unknown'],
                'codes':[{'bucket':bucket,'code':code} for bucket,code in sorted(pairs_seen)[:16]]}
        # Only closed enum, bounded counts, fixed allowlisted codes.
        return report
    except Exception:
        return empty('unavailable')


# HELD future actual-only passive supported desktop preflight.
# NOT FOR EXECUTION. This is not a WGC capture test or proof of UIA/provider,
# focus, same monitor geometry or PMv2 of other processes. The exact actual
# host independently sets/checks its own PMv2 and repeats desktop preflight
# before any marker launch; the exact Rust role checks ordinary WGC support
# before any picker/capture, then actual identities/consent/oracle.
# No role, screenshot, window enumeration, input, foreground, desktop switch
# or user machine access in this passive preflight.

def verify_supported_actual_host_desktop():
    global stage
    stage='supported hosted Windows interactive desktop preflight'
    import ctypes as C
    from ctypes import wintypes as W
    need(os.name=='nt' and sys.getwindowsversion().build>=26100
         and os.environ.get('RUNNER_ENVIRONMENT')=='github-hosted'
         and os.environ.get('RUNNER_OS')=='Windows'
         and os.environ.get('GITHUB_EVENT_NAME')=='pull_request'
         and os.environ.get('GITHUB_REPOSITORY')=='muxby/manus-ai-agent'
         and C.sizeof(C.c_void_p)==8 and C.sizeof(C.c_wchar)==2
         and C.sizeof(W.DWORD)==4 and C.sizeof(W.BOOL)==4)
    kernel=C.WinDLL('kernel32.dll',use_last_error=True,winmode=0x00000800)
    user=C.WinDLL('user32.dll',use_last_error=True,winmode=0x00000800)
    HANDLE=W.HANDLE;DWORD=W.DWORD;BOOL=W.BOOL;PVOID=C.c_void_p
    class UserObjectFlags(C.Structure):
        _fields_=[('inherit',BOOL),('reserved',BOOL),('flags',DWORD)]
    need(C.sizeof(UserObjectFlags)==12 and
         tuple(getattr(UserObjectFlags,k).offset for k,_ in UserObjectFlags._fields_)==(0,4,8))
    def bind(dll,name,rest,args):
        fn=getattr(dll,name);fn.restype=rest;fn.argtypes=args;return fn
    session=bind(kernel,'ProcessIdToSessionId',BOOL,[DWORD,C.POINTER(DWORD)])
    current_tid=bind(kernel,'GetCurrentThreadId',DWORD,[])
    current_pid=bind(kernel,'GetCurrentProcessId',DWORD,[])
    station=bind(user,'GetProcessWindowStation',HANDLE,[])
    thread_desktop=bind(user,'GetThreadDesktop',HANDLE,[DWORD])
    open_input=bind(user,'OpenInputDesktop',HANDLE,[DWORD,BOOL,DWORD])
    close_desktop=bind(user,'CloseDesktop',BOOL,[HANDLE])
    object_info=bind(user,'GetUserObjectInformationW',BOOL,[HANDLE,C.c_int,PVOID,DWORD,C.POINTER(DWORD)])
    def valid(h):
        return type(h) is int and 0<h<2**63
    def name(h):
        need(valid(h))
        buffer=C.create_unicode_buffer(128);n=DWORD()
        need(object_info(h,2,C.byref(buffer),C.sizeof(buffer),C.byref(n))
             and 2<=n.value<=C.sizeof(buffer) and n.value%2==0)
        value=buffer.value
        need(0<len(value)<len(buffer) and n.value==(len(value)+1)*2)
        return value
    pid=current_pid();tid=current_tid();sid=DWORD()
    need(pid==os.getpid() and pid>0 and tid>0 and session(pid,C.byref(sid)) and sid.value>0)
    borrowed_station=station();borrowed_thread=thread_desktop(tid)
    flags=UserObjectFlags();n=DWORD()
    need(valid(borrowed_station) and valid(borrowed_thread)
         and object_info(borrowed_station,1,C.byref(flags),C.sizeof(flags),C.byref(n))
         and n.value==C.sizeof(flags) and bool(flags.flags&1)
         and name(borrowed_station)=='WinSta0' and name(borrowed_thread)=='Default')
    actual_input=open_input(0,False,1)
    need(valid(actual_input))
    try:
        need(name(actual_input)=='Default' and station()==borrowed_station
             and thread_desktop(tid)==borrowed_thread)
        again=DWORD()
        need(session(pid,C.byref(again)) and again.value==sid.value)
    finally:
        need(bool(close_desktop(actual_input)))
    # Borrowed station/thread handles are never closed or changed. A fixed
    # typed PASS is a passive prerequisite only; no capture/input authority.


# HELD future actual-only parent source/provenance envelope and pure child
# verification definitions. NOT FOR EXECUTION. No entry point. Do not put this
# in the active compiler-only gate. The final actual checker must separately
# pin ACTUAL_SOURCE_COUNT and ACTUAL_CHECKER_RELPATH and all actual role/module
# source bodies after exact compiler prerequisite success/current and review.
# Functions explicitly named "parent" may use existing Git/metadata only OUTSIDE
# the retained outer cap4 job. All pure child paths below use only fixed files,
# bounded read-only bytes/identity checks, PE parsing, no Git/PS/Cargo/subprocess.

def _actual_identity(st):
    return [st.st_dev,st.st_ino,st.st_size,st.st_mtime_ns]

def _actual_stable_receipt(path,maximum,allow_empty=False):
    # Same receipt shape as the exact R2 compiler file_receipt and Native
    # outer supervisor. Empty stderr is permitted only at its fixed slot.
    path=physical(str(path),True)
    before=path.stat()
    need(type(maximum) is int and 0<=before.st_size<=maximum
         and (allow_empty or before.st_size>0))
    h=hashlib.sha256();used=0
    with path.open('rb') as f:
        need(_actual_identity(os.fstat(f.fileno()))==_actual_identity(before))
        for block in iter(lambda:f.read(1024*1024),b''):
            used+=len(block);need(used<=maximum);h.update(block)
        need(_actual_identity(os.fstat(f.fileno()))==_actual_identity(before))
    after=physical(str(path),True).stat()
    need(used==before.st_size and _actual_identity(after)==_actual_identity(before))
    return {'path':str(path),'identity':_actual_identity(after),'sha256':h.hexdigest()}

def _actual_stable_bytes(path,maximum,allow_empty=False):
    # Bounded source/envelope/receipt bodies only; no arbitrary executable
    # or large compiler log loaded into memory through this helper.
    path=physical(str(path),True);before=path.stat()
    need(type(maximum) is int and 0<=before.st_size<=maximum
         and (allow_empty or before.st_size>0))
    with path.open('rb') as f:
        need(_actual_identity(os.fstat(f.fileno()))==_actual_identity(before))
        raw=f.read(maximum+1)
        need(_actual_identity(os.fstat(f.fileno()))==_actual_identity(before))
    after=physical(str(path),True).stat()
    need(len(raw)==before.st_size and len(raw)<=maximum
         and _actual_identity(after)==_actual_identity(before))
    return raw,{'path':str(path),'identity':_actual_identity(after),
                'sha256':hashlib.sha256(raw).hexdigest()}

def _actual_relative_source(rel):
    need(isinstance(rel,str) and 0<len(rel.encode('utf-8'))<=1024
         and '\\' not in rel and ':' not in rel and '\0' not in rel)
    parts=rel.split('/')
    need(0<len(parts)<=32 and not any(x in ('','.','..') for x in parts))
    return parts

def _actual_source_row(rel,expected):
    # Parent has already verified exact Git checkout normalization. Child
    # repeats only raw SHA, identity and canonical blob, never hash-object.
    parts=_actual_relative_source(rel)
    need(re.fullmatch(r'[0-9a-f]{40}',expected))
    path=physical(str(repo.joinpath(*parts)),True);need(path.is_relative_to(repo))
    raw,receipt=_actual_stable_bytes(path,4*1024*1024,allow_empty=True)
    if blob(raw)!=expected:
        lf=raw.replace(b'\r\n',b'\n')
        need(raw!=lf and b'\r' not in lf and b'\0' not in lf and blob(lf)==expected)
    return {'path':rel,'mode':'100644','blob':expected,
            'identity':receipt['identity'],'sha256':receipt['sha256']}

def _actual_source_tree(rows):
    # Pure canonical Git tree hash over the exact parent-sealed leaf map:
    # every source leaf 100644, directory order by UTF-8 name plus '/'.
    root={}
    for row in rows:
        rel=row['path'];parts=_actual_relative_source(rel);current=root
        for part in parts[:-1]:
            value=current.setdefault(part,{})
            need(type(value) is dict);current=value
        need(parts[-1] not in current)
        current[parts[-1]]=row['blob']
    def digest(tree):
        need(len(tree)==len({k.casefold() for k in tree}))
        body=bytearray()
        keys=sorted(tree,key=lambda k:k.encode('utf-8')+(b'/' if type(tree[k]) is dict else b''))
        for name in keys:
            value=tree[name]
            if type(value) is dict:mode=b'40000';sha=digest(value)
            else:mode=b'100644';sha=value
            need(re.fullmatch(r'[0-9a-f]{40}',sha))
            body.extend(mode+b' '+name.encode('utf-8')+b'\0'+bytes.fromhex(sha))
        return hashlib.sha1(('tree '+str(len(body))+'\0').encode('ascii')+body).hexdigest()
    return digest(root)

def _actual_pure_source_inventory(rows,tree):
    # NO subprocess, Git, config loader, metadata or compiler. Complete source
    # leaf and physical parent inventory, with the same two known opaque
    # subtrees (.git and compiled target) as the exact parent's rust phase.
    need(type(ACTUAL_SOURCE_COUNT) is int and 817<ACTUAL_SOURCE_COUNT<=1024
         and type(rows) is list and len(rows)==ACTUAL_SOURCE_COUNT
         and re.fullmatch(r'[0-9a-f]{40}',tree))
    by_path={};total_bytes=0;previous=None
    for row in rows:
        need(type(row) is dict and set(row)=={'path','mode','blob','identity','sha256'}
             and row['mode']=='100644' and type(row['identity']) is list
             and len(row['identity'])==4 and all(type(x) is int for x in row['identity'])
             and 0<=row['identity'][2]<=4*1024*1024
             and re.fullmatch(r'[0-9a-f]{64}',row['sha256']))
        rel=row['path'];_actual_relative_source(rel)
        key=rel.encode('utf-8')
        need(rel not in by_path and (previous is None or previous<key))
        previous=key
        current=_actual_source_row(rel,row['blob'])
        need(current==row)
        by_path[rel]=row
        total_bytes+=row['identity'][2];need(total_bytes<=16*1024*1024)
    need(len(by_path)==ACTUAL_SOURCE_COUNT and len({p.casefold() for p in by_path})==ACTUAL_SOURCE_COUNT
         and all(rel in by_path and by_path[rel]['blob']==expected for rel,expected in pins.items())
         and ACTUAL_CHECKER_RELPATH in by_path and _actual_source_tree(rows)==tree)
    checker_raw,_=_actual_stable_bytes(proof/'check.py',512*1024)
    need(blob(checker_raw)==by_path[ACTUAL_CHECKER_RELPATH]['blob'])
    children={'':{}}
    def add(rel,leaf):
        parts=_actual_relative_source(rel)
        for i,name in enumerate(parts):
            parent='/'.join(parts[:i]);kind='directory' if i<len(parts)-1 else leaf
            entries=children.setdefault(parent,{})
            if name in entries:need(entries[name]==kind)
            else:entries[name]=kind
            if kind=='directory':children.setdefault('/'.join(parts[:i+1]),{})
    for rel in by_path:add(rel,'file')
    add('.git','opaque');add('src-tauri/target','opaque')
    need(1<=len(children)<=2048 and sum(len(v) for v in children.values())<=4096)
    for rel,entries in children.items():
        directory=repo if rel=='' else repo.joinpath(*rel.split('/'))
        need(physical(str(directory)).is_relative_to(repo)
             and len(entries)==len({name.casefold() for name in entries}))
        seen=set()
        with os.scandir(directory) as stream:
            for entry in stream:
                need(len(seen)<len(entries) and entry.name in entries and entry.name not in seen)
                need(physical(str(directory/entry.name),entries[entry.name]=='file').is_relative_to(repo))
                seen.add(entry.name)
        need(seen==set(entries))
    return by_path

def _actual_private_receipt_specs():
    # Fixed internal slots, never take file paths, sizes or command selectors
    # from the envelope. Parent authenticates the current actual compiler
    # outputs before sealing; child binds their immutable raw receipts.
    own_python=physical(str(Path(sys.executable)),True)
    need(own_python.name.casefold()=='python.exe')
    return (
      ('python',own_python,512*1024*1024,False),
      ('checker',proof/'check.py',512*1024,False),
      ('metadata',proof/'meta.json',64*1024*1024,False),
      ('rust-jsonl',proof/'rust.jsonl',64*1024*1024,False),
      ('rust-stderr',proof/'rust.err',16*1024*1024,True),
      ('rust-identity',proof/'rust-harness-identity.json',16384,False),
      ('role-compile',proof/'role-compile-seal.json',65536,False),
      ('acl-seal',proof/'owned-root-acl-seal.receipt',64,False),
      ('acl-check',proof/'owned-root-acl-check.receipt',64,False),
    )

def _actual_private_receipts():
    return {name:_actual_stable_receipt(path,cap,empty)
            for name,path,cap,empty in _actual_private_receipt_specs()}

def _actual_exact_acl_token(phase):
    # Pure existing receipt check, not a PowerShell ACL operation.
    slots={'seal':('owned-root-acl-seal.receipt',b'OWNED_ROOT_ACL_SEALED\n'),
           'check':('owned-root-acl-check.receipt',b'OWNED_ROOT_ACL_CHECKED\n'),
           'post':('owned-root-acl-post.receipt',b'OWNED_ROOT_ACL_POST\n')}
    need(phase in slots);name,token=slots[phase]
    raw,receipt=_actual_stable_bytes(proof/name,64)
    need(raw==token);return receipt

def _actual_parent_fresh_compiler_state(post):
    # PARENT ONLY, outside retained outer cap4. Existing exact full source,
    # Git, locked metadata and actual no-run compiler proof are unchanged.
    # No compiler rerun, no role import, no ACL mutation in this verifier.
    need(type(post) is bool)
    config_gate();source_inventory('final' if post else 'rust');metadata()
    binary=inspect_harness()
    seal=read_json(proof/'role-compile-seal.json',65536)
    need(set(seal)=={'support','marker_inputs','marker_original','rust_original','marker_entry','rust_entry','marker_staged','rust_staged'})
    need(type(seal['support']) is dict and all(type(v) is list and len(v)==2 for v in seal['support'].values()))
    verify_fixed_stage_c_support_sources({k:tuple(v) for k,v in seal['support'].items()})
    need(exact_marker_compile_current_receipts()==seal['marker_inputs'])
    original=physical(str(proof/'csharp'/'owned-marker-stage-c.exe'),True)
    need(file_receipt(original)==seal['marker_original'] and managed_marker_pe(original)==seal['marker_entry']
         and file_receipt(binary)==seal['rust_original'] and native_owned_harness_pe(binary)==seal['rust_entry']
         and read_json(proof/'rust-harness-identity.json',16384)==seal['rust_original'])
    for name in ('marker','rust'):
        need(seal[name+'_original']['sha256']==seal[name+'_staged']['sha256']
             and seal[name+'_original']['identity'][2]==seal[name+'_staged']['identity'][2])
    verify_current_owned_root_copies(seal['marker_staged'],seal['rust_staged'],seal['marker_entry'],seal['rust_entry'])
    _actual_exact_acl_token('seal');_actual_exact_acl_token('check')
    if post:_actual_exact_acl_token('post')
    else:absent(proof/'owned-root-acl-post.receipt')
    return seal

def _actual_parent_current_source_rows():
    # PARENT ONLY. Read the already exact verified Git source leaf inventory
    # from current HEAD, and construct the child's pure authenticated envelope.
    expected={}
    for raw in git('ls-tree','-r','-z','HEAD').split(b'\0'):
        if not raw:continue
        m=re.fullmatch(rb'100644 blob ([0-9a-f]{40})\t(.+)',raw);need(m is not None)
        rel=m[2].decode('utf-8','strict');_actual_relative_source(rel)
        need(rel not in expected);expected[rel]=m[1].decode('ascii')
    need(len(expected)==ACTUAL_SOURCE_COUNT)
    rows=[_actual_source_row(rel,expected[rel]) for rel in sorted(expected,key=lambda p:p.encode('utf-8'))]
    tree=git('rev-parse','HEAD^{tree}').decode().strip()
    need(re.fullmatch(r'[0-9a-f]{40}',tree) and _actual_source_tree(rows)==tree
         and git('rev-parse','HEAD').decode().strip()==source_sha)
    _actual_pure_source_inventory(rows,tree)
    return rows,tree

def make_parent_actual_seal_after_fresh_compile():
    # PARENT ONLY, after exact same-run compile_fixed_roles_only and check
    # ACL, before loading the exact outer supervisor. No child exists yet.
    global stage
    stage='fresh current actual parent compiler/source/image seal'
    _actual_parent_fresh_compiler_state(False)
    absent(proof/'actual-parent-seal.json')
    absent(proof/'actual-child-terminal.receipt')
    absent(proof/'actual-outer-terminal.receipt')
    rows,tree=_actual_parent_current_source_rows()
    private=_actual_private_receipts()
    body={'version':1,'head':source_sha,'tree':tree,'source_count':ACTUAL_SOURCE_COUNT,
          'repo':str(repo),'proof':str(proof),'owned_root':str(owned_root),
          'rows':rows,'private':private}
    raw=json.dumps(body,sort_keys=True,separators=(',',':'),ensure_ascii=True,allow_nan=False).encode('ascii')
    need(0<len(raw)<=4*1024*1024)
    p=proof/'actual-parent-seal.json'
    with p.open('xb') as f:
        need(f.write(raw)==len(raw));f.flush();os.fsync(f.fileno())
    current,receipt=_actual_stable_bytes(p,4*1024*1024)
    need(current==raw)
    # Parent's full current Git/compile and copied images stay bound before
    # returning receipts to exact outer supervisor. No role execution.
    _actual_parent_fresh_compiler_state(False)
    need(_actual_private_receipts()==private)
    return body,receipt

def read_parent_actual_seal_local(expected_sha):
    # PURE CHILD/PARENT verifier, no Git/PS/Cargo. This is only invoked in
    # actual child after fixed original outer INIT is authenticated against
    # the expected raw SHA, or outside job in the trusted parent.
    need(type(expected_sha) is bytes and len(expected_sha)==32 and any(expected_sha))
    raw,receipt=_actual_stable_bytes(proof/'actual-parent-seal.json',4*1024*1024)
    need(bytes.fromhex(receipt['sha256'])==expected_sha)
    body=decode(raw.decode('ascii','strict'))
    need(type(body) is dict and set(body)=={'version','head','tree','source_count','repo','proof','owned_root','rows','private'}
         and json.dumps(body,sort_keys=True,separators=(',',':'),ensure_ascii=True,allow_nan=False).encode('ascii')==raw
         and type(body['version']) is int and body['version']==1
         and body['head']==source_sha and re.fullmatch(r'[0-9a-f]{40}',source_sha)
         and type(body['source_count']) is int and body['source_count']==ACTUAL_SOURCE_COUNT
         and body['repo']==str(repo) and body['proof']==str(proof) and body['owned_root']==str(owned_root))
    temp=physical(str(Path(os.environ['RUNNER_TEMP'])))
    need(physical(str(repo))==physical(os.environ['GITHUB_WORKSPACE'])
         and physical(str(proof)).parent==temp and physical(str(owned_root)).parent==temp
         and proof!=owned_root and not proof.is_relative_to(repo) and not owned_root.is_relative_to(repo)
         and re.fullmatch(r'wgc-stage-c-role-compile\.[A-Za-z0-9]+',proof.name)
         and re.fullmatch(r'wgc-stage-c-owned\.[A-Za-z0-9]+',owned_root.name))
    by_path=_actual_pure_source_inventory(body['rows'],body['tree'])
    need(type(body['private']) is dict and body['private']==_actual_private_receipts())
    need(_actual_exact_acl_token('seal')==body['private']['acl-seal']
         and _actual_exact_acl_token('check')==body['private']['acl-check'])
    return body,by_path,receipt

def verify_actual_role_compile_local(body,by_path):
    # PURE CHILD local immutable compiler/support/image receipts. The original
    # parent made these from actual signed/no-run provenance; no metadata,
    # Git, PowerShell, compiler or subprocess is invoked by this function.
    raw,receipt=_actual_stable_bytes(proof/'role-compile-seal.json',65536)
    need(receipt==body['private']['role-compile'])
    seal=decode(raw.decode('utf-8','strict'))
    need(type(seal) is dict and set(seal)=={'support','marker_inputs','marker_original','rust_original','marker_entry','rust_entry','marker_staged','rust_staged'})
    support=seal['support']
    specs=stage_c_support_source_seals()  # future exact fixed extended source list
    need(type(support) is dict and set(support)=={row[0] for row in specs})
    module_names=set()
    for rel,expected,length,sha,name in specs:
        need(rel in by_path and by_path[rel]['blob']==expected and pins.get(rel)==expected)
        pair=support[rel];need(type(pair) is list and len(pair)==2)
        source=physical(str(repo.joinpath(*_actual_relative_source(rel))),True)
        current=file_receipt(source)
        need(current==pair[0] and current['identity']==by_path[rel]['identity'] and current['sha256']==by_path[rel]['sha256'])
        if name is None:need(pair[1] is None)
        else:
            target=physical(str(proof.joinpath(*_actual_relative_source(name))),True)
            staged=file_receipt(target)
            need(target.is_relative_to(proof) and staged==pair[1]
                 and staged['identity'][2]==length and staged['sha256']==sha)
            if name.startswith('role_modules/'):module_names.add(Path(name).name)
    # Actual-only module inventory is fixed by exact future source integration;
    # no pure wire-case file or extra pycache/ambient module in this directory.
    need(module_names=={'owned_stage_c_wire.py','owned_stage_c_host.py','owned_stage_c_outer_wire.py',
                        'owned_stage_c_outer_child.py','owned_stage_c_outer_supervisor.py'}
         and sorted(p.name for p in physical(str(proof/'role_modules')).iterdir())==sorted(module_names))
    # This existing helper is pure filesystem/receipt checking. It does not
    # invoke C#, PowerShell, compiler or inspect arbitrary process/desktop.
    need(exact_marker_compile_current_receipts()==seal['marker_inputs'])
    original_marker=physical(str(proof/'csharp'/'owned-marker-stage-c.exe'),True)
    rust_lexical=Path(seal['rust_original']['path'])
    need(rust_lexical.is_absolute() and rust_lexical.is_relative_to(target_root))
    rel=rust_lexical.relative_to(target_root).parts
    if rel and rel[0]=='x86_64-pc-windows-msvc':rel=rel[1:]
    deps=len(rel)==3 and rel[:2]==('release','deps')
    unit=len(rel)==6 and rel[:3]==('release','build','manus-windows-window-preview') and re.fullmatch(r'[0-9a-f]{16}',rel[3]) and rel[4]=='out'
    need((deps or unit) and re.fullmatch(r'manus_windows_window_preview-[0-9a-f]{16}\.exe',rel[-1]))
    original_rust=physical(str(rust_lexical),True)
    need(file_receipt(original_marker)==seal['marker_original'] and managed_marker_pe(original_marker)==seal['marker_entry']
         and file_receipt(original_rust)==seal['rust_original'] and native_owned_harness_pe(original_rust)==seal['rust_entry'])
    identity_raw,identity_receipt=_actual_stable_bytes(proof/'rust-harness-identity.json',16384)
    need(identity_receipt==body['private']['rust-identity']
         and decode(identity_raw.decode('utf-8','strict'))==seal['rust_original'])
    for name in ('marker','rust'):
        need(seal[name+'_original']['sha256']==seal[name+'_staged']['sha256']
             and seal[name+'_original']['identity'][2]==seal[name+'_staged']['identity'][2])
    # Existing helper is pure PE/current copied file verification, no launch.
    verify_current_owned_root_copies(seal['marker_staged'],seal['rust_staged'],seal['marker_entry'],seal['rust_entry'])
    return seal


# HELD actual-only trusted private source module loader. NOT FOR EXECUTION.
# Exact five source files only; retained verified raw bytes, never ambient
# module search or pycache. This will be included only in the separately
# reviewed actual checker after exact compiler-only prerequisite success.
# No role import in compiler-only phases, no arbitrary path/name/source.

class FixedActualModules:
    _specs={
      'owned_stage_c_wire':(7817,'29ff499c5faff6fdb9b7cc0e8b812b0c29cf7251','15a54151797c3b10e60c150c9a10a906d5fee2a64403c57e4cde2b7f0a7a2f74'),
      'owned_stage_c_host':(35789,'a04c5b5af6c7f7b5af5cf1c41cecd93f3afd5f6c','677505aeab589f80813e879377547c7c3e29894b983948aac161e41eacfb78fe'),
      'owned_stage_c_outer_wire':(6666,'e1bf0920f59a365784d71358769a7a41f0475b93','7c8ff9b1476783e7b931bd16614bc02c790aa3c8bb00ce3c95791fa8d680c4e0'),
      'owned_stage_c_outer_child':(8783,'c1e14140ae341849b4fec4bfd78f94de59e16852','5a88fc27c873e01c34cf01e39737d7b4c4a77c910565eace6dca45b1305ddcea'),
      'owned_stage_c_outer_supervisor':(36279,'ff6b2bb7cbb37587d1c7aa3ffab4b0a2f1741edb','a7101c1710ec7496f942949d19e7495dc3c6468da45190f77733e44c72c604ca'),
    }
    def __init__(self,kind):
        # Only literal internal construction in exact parent/child/final
        # phases; no external name, argv, path or callback.
        import ctypes as C
        from ctypes import wintypes as W
        need(kind in ('parent','child','final') and os.name=='nt'
             and sys.flags.isolated==1 and sys.dont_write_bytecode
             and C.sizeof(C.c_void_p)==8 and C.sizeof(C.c_wchar)==2 and
             C.sizeof(W.DWORD)==4 and C.sizeof(W.BOOL)==4)
        self.kind=kind;self.C=C;self.W=W
        self.root=physical(str(proof/'role_modules'))
        self.old_sys_path=list(sys.path);self.held={};self.loaded={};self.closed=False
        need(self.root.parent==proof and all(name not in sys.modules for name in self._specs))
        self._inventory()
        C=C;W=W;kernel=C.WinDLL('kernel32.dll',use_last_error=True,winmode=0x00000800)
        HANDLE=W.HANDLE;DWORD=W.DWORD;BOOL=W.BOOL;PVOID=C.c_void_p
        class FT(C.Structure):
            _fields_=[('low',DWORD),('high',DWORD)]
        class FileInfo(C.Structure):
            _fields_=[('attributes',DWORD),('creation',FT),('access',FT),('write',FT),
                      ('volume',DWORD),('size_high',DWORD),('size_low',DWORD),
                      ('links',DWORD),('index_high',DWORD),('index_low',DWORD)]
        need(C.sizeof(FT)==8 and C.sizeof(FileInfo)==52 and
             tuple(getattr(FileInfo,k).offset for k,_ in FileInfo._fields_)==(0,4,12,20,28,32,36,40,44,48))
        self.FileInfo=FileInfo
        def bind(name,rest,args):
            fn=getattr(kernel,name);fn.restype=rest;fn.argtypes=args;return fn
        self._create=bind('CreateFileW',HANDLE,[W.LPCWSTR,DWORD,DWORD,PVOID,DWORD,DWORD,HANDLE])
        self._info=bind('GetFileInformationByHandle',BOOL,[HANDLE,C.POINTER(FileInfo)])
        self._final=bind('GetFinalPathNameByHandleW',DWORD,[HANDLE,W.LPWSTR,DWORD,DWORD])
        self._typ=bind('GetFileType',DWORD,[HANDLE])
        self._flags=bind('GetHandleInformation',BOOL,[HANDLE,C.POINTER(DWORD)])
        self._read=bind('ReadFile',BOOL,[HANDLE,PVOID,DWORD,C.POINTER(DWORD),PVOID])
        self._seek=bind('SetFilePointerEx',BOOL,[HANDLE,C.c_int64,C.POINTER(C.c_int64),DWORD])
        self._close=bind('CloseHandle',BOOL,[HANDLE])

    def _inventory(self):
        need(not self.closed and physical(str(self.root))==self.root and self.root.parent==proof
             and sorted(p.name for p in self.root.iterdir())==sorted(name+'.py' for name in self._specs)
             and sys.path==self.old_sys_path)

    def _held_source(self,name):
        C=self.C;W=self.W
        need(not self.closed and name in self._specs)
        size,expected_blob,expected_sha=self._specs[name]
        need(0<size<=65536)
        path=physical(str(self.root/(name+'.py')),True)
        need(path.parent==self.root)
        if name not in self.held:
            h=self._create(str(path),0x80000000,1,None,3,0x00200080,None)
            need(type(h) is int and 0<h<2**63 and h not in self.held.values())
            self.held[name]=h
        h=self.held[name]
        def ident():
            f=self.FileInfo();bits=W.DWORD();target=C.create_unicode_buffer(32768)
            n=self._final(h,target,len(target),0)
            need(self._typ(h)==1 and self._flags(h,C.byref(bits)) and not(bits.value&1)
                 and self._info(h,C.byref(f)) and not(f.attributes&(0x400|0x10))
                 and f.links==1 and ((f.index_high<<32)|f.index_low)!=0
                 and 0<n<len(target) and n==len(target.value) and target.value.startswith('\\\\?\\')
                 and os.path.normcase(target.value[4:])==os.path.normcase(str(path))
                 and ((f.size_high<<32)|f.size_low)==size)
            return (f.volume,(f.index_high<<32)|f.index_low,
                    (f.creation.high<<32)|f.creation.low,(f.write.high<<32)|f.write.low,size)
        before=ident()
        pos=C.c_int64();need(self._seek(h,0,C.byref(pos),0) and pos.value==0)
        buf=C.create_string_buffer(size);used=0
        try:
            while used<size:
                count=W.DWORD()
                need(self._read(h,C.byref(buf,used),size-used,C.byref(count),None)
                     and 0<count.value<=size-used)
                used+=count.value
            extra=C.create_string_buffer(1);count=W.DWORD()
            need(self._read(h,extra,1,C.byref(count),None) and count.value==0)
            raw=buf.raw
            need(len(raw)==size and hashlib.sha256(raw).hexdigest()==expected_sha
                 and blob(raw)==expected_blob and ident()==before and physical(str(path),True)==path)
            return path,raw
        finally:
            C.memset(buf,0,size)

    def _load(self,name):
        # Only the exact fixed import groups below can call this function.
        import importlib.util
        import importlib.machinery
        need(name not in self.loaded and name not in sys.modules and name in self._specs)
        self._inventory();path,raw=self._held_source(name)
        spec=importlib.util.spec_from_file_location(name,str(path))
        need(spec is not None and spec.name==name and spec.origin==str(path)
             and type(spec.loader) is importlib.machinery.SourceFileLoader)
        module=importlib.util.module_from_spec(spec)
        sys.modules[name]=module;self.loaded[name]=module
        # Compile/execute only these independently reviewed, retained exact
        # raw source bytes under their fixed module identities. Never call
        # loader.get_code/exec_module, which could consult a pycache. Ordinary
        # standard-lib imports and preloaded fixed peer names only.
        code=compile(raw,str(path),'exec',dont_inherit=True)
        exec(code,module.__dict__)
        need(module.__name__==name and module.__file__==str(path) and module.__spec__ is spec
             and module.__loader__ is spec.loader and sys.modules.get(name) is module)
        self._inventory();self._held_source(name)
        return module

    def load_parent(self):
        need(self.kind=='parent' and not self.loaded and not self.closed)
        wire=self._load('owned_stage_c_outer_wire')
        supervisor=self._load('owned_stage_c_outer_supervisor')
        return wire,supervisor

    def load_outer_child(self):
        need(self.kind=='child' and not self.loaded and not self.closed)
        wire=self._load('owned_stage_c_outer_wire')
        child=self._load('owned_stage_c_outer_child')
        return wire,child

    def load_child_host_after_auth(self):
        # Actual checker calls only after exact outer INIT + pure parent seal;
        # child module independently checks existing immutable phase1.
        need(self.kind=='child' and list(self.loaded)==['owned_stage_c_outer_wire','owned_stage_c_outer_child'] and not self.closed)
        self.loaded['owned_stage_c_outer_child'].verify_fixed_outer_child_before_host()
        inner_wire=self._load('owned_stage_c_wire')
        host=self._load('owned_stage_c_host')
        self.loaded['owned_stage_c_outer_child'].verify_fixed_outer_child_before_host()
        return inner_wire,host

    def load_final_wire(self):
        need(self.kind=='final' and not self.loaded and not self.closed)
        return self._load('owned_stage_c_outer_wire')

    def verify_current(self):
        self._inventory()
        need(set(self.held)==set(self.loaded))
        for name,module in self.loaded.items():
            need(sys.modules.get(name) is module and module.__name__==name
                 and module.__file__==str(self.root/(name+'.py')))
            self._held_source(name)
        need(all(name in self.loaded or name not in sys.modules for name in self._specs))

    def close(self):
        # Checked same original handles, no new open/close of arbitrary
        # module handles. A failed source/module/handle check is nonpositive.
        need(not self.closed)
        bad=False
        try:self.verify_current()
        except Exception:bad=True
        for name,module in reversed(tuple(self.loaded.items())):
            if sys.modules.get(name) is module:del sys.modules[name]
            else:bad=True
        for h in reversed(tuple(self.held.values())):
            try:
                if not self._close(h):bad=True
            except Exception:bad=True
        self.loaded.clear();self.held.clear();self.closed=True
        need(not bad and all(name not in sys.modules for name in self._specs)
             and sys.path==self.old_sys_path)


# HELD future actual-only parent/child/final link definitions.
# NOT FOR EXECUTION until separately sealed reviewed actual gate. No entry
# point or arbitrary process, path, HWND, module, provider or command.
# Existing compiler-only phases never call these definitions.

def _actual_own_python_image():
    # Own current image only; no PID reopen/foreign lookup. Parent already
    # retains the same actual interpreter image under deny-write/delete.
    import ctypes as C
    from ctypes import wintypes as W
    need(os.name=='nt' and C.sizeof(C.c_void_p)==8 and C.sizeof(C.c_wchar)==2)
    kernel=C.WinDLL('kernel32.dll',use_last_error=True,winmode=0x00000800)
    image=kernel.GetModuleFileNameW;image.restype=W.DWORD
    image.argtypes=[W.HANDLE,W.LPWSTR,W.DWORD]
    buf=C.create_unicode_buffer(32768);n=image(None,buf,len(buf))
    need(0<n<len(buf) and n==len(buf.value))
    actual=physical(str(Path(buf.value)),True)
    expected=physical(str(Path(sys.executable)),True)
    need(actual.name.casefold()=='python.exe' and
         os.path.normcase(str(actual))==os.path.normcase(str(expected)))
    actual_receipt=_actual_stable_receipt(actual,512*1024*1024)
    measured=_actual_stable_receipt(expected,512*1024*1024)
    need(actual_receipt['sha256']==measured['sha256']
         and actual_receipt['identity']==measured['identity'])
    return measured

def _write_fixed_actual_terminal(which,raw):
    # No input paths; only the two exact private terminal slots and frames.
    slots={'child':('actual-child-terminal.receipt',256,b'MNSC2END'),
           'outer':('actual-outer-terminal.receipt',320,b'MNSC2SUP')}
    need(which in slots);name,size,magic=slots[which]
    need(type(raw) is bytes and len(raw)==size and raw.startswith(magic))
    p=proof/name;absent(p)
    with p.open('xb') as f:
        need(f.write(raw)==size);f.flush();os.fsync(f.fileno())
    measured,receipt=_actual_stable_bytes(p,size)
    need(measured==raw and receipt['identity'][2]==size)
    return receipt

def run_actual_child_pure():
    # This branch is invoked only as the exact outer original checker
    # process: no Git/PS/Cargo/metadata/config_gate/source_inventory or
    # compiler subprocess, no output except fixed private outer frames.
    # Actual outer job cap4 counts this child + three fixed inner originals.
    modules=FixedActualModules('child')
    child=None;terminal=None
    try:
        python_receipt=_actual_own_python_image()
        checker_receipt=_actual_stable_receipt(proof/'check.py',512*1024)
        parent_raw,parent_receipt=_actual_stable_bytes(proof/'actual-parent-seal.json',4*1024*1024)
        python_sha=bytes.fromhex(python_receipt['sha256'])
        checker_sha=bytes.fromhex(checker_receipt['sha256'])
        parent_sha=bytes.fromhex(parent_receipt['sha256'])
        outer_wire,child=modules.load_outer_child()
        binding=child.bind_fixed_outer_child(python_sha,checker_sha,parent_sha)
        need(type(binding) is outer_wire.Binding and binding.valid()
             and binding.python_sha==python_sha and binding.checker_sha==checker_sha
             and binding.parent_seal_sha==parent_sha)
        # Authentic original INIT first; its earlier hard parent watcher
        # bounds pure checks, module load and the sole actual inner host.
        body,by_path,actual_parent_receipt=read_parent_actual_seal_local(parent_sha)
        need(actual_parent_receipt==parent_receipt
             and body['private']['python']==python_receipt
             and body['private']['checker']==checker_receipt)
        seal=verify_actual_role_compile_local(body,by_path)
        absent(proof/'owned-root-acl-post.receipt')
        absent(proof/'actual-child-terminal.receipt')
        absent(proof/'actual-outer-terminal.receipt')
        verify_supported_actual_host_desktop()
        child.verify_fixed_outer_child_before_host()
        _,host=modules.load_child_host_after_auth()
        modules.verify_current()
        child.verify_fixed_outer_child_before_host()
        # Exactly one actual fixed inner host. The host itself verifies
        # actual PMv2/desktop, original handles/role3 barrier, exact picker
        # consent and actual marker frame/oracle/cleanup. No arbitrary path
        # or coordinate passed to this host; only actual compiler receipts.
        marker=seal['marker_staged'];rust=seal['rust_staged']
        outcome=host._run_fixed_owned_stage_c(
            owned_root,
            host.FixedCompiledImage(marker['identity'][2],bytes.fromhex(marker['sha256'])),
            host.FixedCompiledImage(rust['identity'][2],bytes.fromhex(rust['sha256'])))
        need(type(outcome) is host.FixedHostOutcome and type(outcome.accepted) is bool
             and type(outcome.cleanup_mask) is int and type(outcome.stage) is str
             and outcome.accepted and outcome.cleanup_mask==0
             and outcome.stage=='final_current_and_cleanup')
        # Local pure source/support/compiled-image checks again. Parent full
        # Git/current and one post ACL are deliberately outside containment
        # after authenticated original child and nested roles have exited.
        later,later_rows,later_receipt=read_parent_actual_seal_local(parent_sha)
        need(later==body and later_receipt==parent_receipt
             and verify_actual_role_compile_local(later,later_rows)==seal)
        need(_actual_own_python_image()==python_receipt
             and _actual_stable_receipt(proof/'check.py',512*1024)==checker_receipt)
        absent(proof/'owned-root-acl-post.receipt')
        modules.verify_current()
        child.verify_fixed_outer_child_after_host()
    finally:
        modules.close()
    # The retained local exact child-module object keeps its original
    # binding/channel after removal from sys.modules. All module source
    # handles closed before preparing/writing any positive terminal file
    # or frame. Recheck existing phase3, original identity/pipes/absolute
    # deadline after close; no new phase or timing budget.
    need(child is not None)
    child.verify_fixed_outer_child_after_host()
    terminal=child.prepare_fixed_outer_terminal()
    need(type(terminal) is bytes and len(terminal)==256)
    _write_fixed_actual_terminal('child',terminal)
    child.send_fixed_outer_terminal(terminal)
    # No stdout or success text. Original process exit0 and exact outer
    # accounting/EOF remain independently required by parent.

# Observer-only closed schema from the exact private outer supervisor.
# This is only displayed after the original actual gate has refused.
# Finite labels, bounded aggregate counts, no raw native IDs/log/frame data.
def checked_outer_membership_observation(value):
    try:
        shapes=frozenset(('not_run','zero','partial','frame','extra','broken','refused'))
        waits=frozenset(('not_run','timeout','signaled','other'))
        queries=frozenset(('not_run','call','false','length','exact'))
        steps=frozenset((
            'not_run','poll_child','poll_stdout','poll_stderr','poll_deadline','poll_wait',
            'ready_read','ready_auth','first_child','first_counts','pid_list_query',
            'pid_list_length','pid_list_counts','pid_list_set','second_child','second_counts',
            'ack_send','ack_close','ack_live'))
        details=frozenset((
            'not_run','entry','child_pre_live','child_identity','child_image',
            'child_job_query','child_job_member','child_process_wait','child_thread_wait',
            'child_post_live','ack_pre_live','ack_frame_shape','ack_before_write_live',
            'ack_write_call','ack_write_exact','ack_post_live','peek_pre_live','peek_call',
            'peek_broken_check','peek_post_live','ready_read_selector','ready_read_peek',
            'ready_read_peek_exact','ready_read_pre_live','ready_read_call','ready_read_exact',
            'ready_read_post_live','poll_stdout_empty','poll_stderr_shape'))
        lives=frozenset(('not_run','deadline','time_ok','watch','watch_ok','cleanup','ok'))
        cleanup_reasons=frozenset((
            'not_run','account_query','zero_ok','zero_total_range',
            'active_wait','active_timeout','watcher_unjoined'))
        def member(v,allowed):
            return type(v) is str and v in allowed
        def bucket(v):
            return (type(v) is int and 0<=v<=16) or (type(v) is str and v=='over16')
        def counts(v):
            if type(v) is not dict or set(v)!={'query','total','active','terminated'} or not member(v['query'],queries):
                return False
            if v['query']=='exact':return all(bucket(v[k]) for k in ('total','active','terminated'))
            return all(v[k] is None for k in ('total','active','terminated'))
        def pidlist(v):
            if type(v) is not dict or set(v)!={'query','assigned','listed','set'} or not member(v['query'],queries):
                return False
            if not member(v['set'],frozenset(('not_run','match','mismatch'))):return False
            if v['query']=='exact':return bucket(v['assigned']) and bucket(v['listed'])
            return v['assigned'] is None and v['listed'] is None and v['set']=='not_run'
        def refused_first_membership(v):
            states=frozenset(('not_run','layout','expected_invalid',
                'before_deadline','before_watch','before_cleanup','query_call',
                'after_deadline','after_watch','after_cleanup','query_false',
                'shape_counts','shape_length','invalid_ids','exact','observer_exception'))
            fields={'state','snapshot_count','expected_intersection','expected_missing','unknown'}
            if type(v) is not dict or set(v)!=fields or not member(v['state'],states):
                return False
            names=('snapshot_count','expected_intersection','expected_missing','unknown')
            if v['state']!='exact':return all(v[k] is None for k in names)
            n,i,m,u=(v[k] for k in names)
            return (all(type(x) is int for x in (n,i,m,u)) and 0<=n<=5
                    and 0<=i<=min(4,n) and m==4-i and u==n-i)
        fields={'step','detail','live','ready_authenticated','stdout_shape','stderr_shape',
                'ready_read_shape','ack_write_shape','poll_wait','process_wait','thread_wait',
                'first_counts','second_counts','pid_list','cleanup_counts','cleanup_reason',
                'refused_first_membership'}
        if type(value) is not dict or set(value)!=fields:return None
        if (not member(value['step'],steps) or not member(value['detail'],details)
                or not member(value['live'],lives) or type(value['ready_authenticated']) is not bool
                or not all(member(value[k],shapes) for k in ('stdout_shape','stderr_shape','ready_read_shape','ack_write_shape'))
                or not all(member(value[k],waits) for k in ('poll_wait','process_wait','thread_wait'))
                or not all(counts(value[k]) for k in ('first_counts','second_counts','cleanup_counts'))
                or not pidlist(value['pid_list']) or not member(value['cleanup_reason'],cleanup_reasons)
                or not refused_first_membership(value['refused_first_membership'])):
            return None
        # The optional one-shot snapshot can exist only after the exact
        # original first-count refusal; no observer can authorize progress.
        if value['refused_first_membership']['state']!='not_run' and not (
                value['step']=='first_counts' and value['ready_authenticated']
                and value['first_counts']=={'query':'exact','total':5,'active':5,'terminated':0}):
            return None
        # Only this finite shape leaves the parent's failure print. An exact
        # aggregate sample is not evidence of a cause or role launch.
        return json.dumps(value,sort_keys=True,separators=(',',':'))
    except Exception:
        return None

def run_actual_parent_outer():
    # PARENT outside outer cap4. Exact fresh compiler-only role proof from
    # this same supported hosted runner; never reuse prior run artifacts.
    import time
    global stage
    stage='actual parent supported desktop and fresh compiler preflight'
    verify_supported_actual_host_desktop()
    body,parent_receipt=make_parent_actual_seal_after_fresh_compile()
    parent_sha=bytes.fromhex(parent_receipt['sha256'])
    python_sha=bytes.fromhex(body['private']['python']['sha256'])
    checker_sha=bytes.fromhex(body['private']['checker']['sha256'])
    seal_before=_actual_parent_fresh_compiler_state(False)
    need(_actual_own_python_image()==body['private']['python'])
    modules=FixedActualModules('parent')
    outer_raw=None;child_end=None
    try:
        stage='exact parent outer-wire and supervisor source'
        wire,supervisor=modules.load_parent()
        modules.verify_current()
        stage='actual hard-bounded outer checker and three originals'
        outcome=supervisor.run_fixed_outer_supervisor(
            proof,owned_root,body['private']['python'],body['private']['checker'],parent_receipt)
        need(type(outcome) is supervisor.FixedOuterNativeOutcome
             and type(outcome.accepted) is bool and type(outcome.cleanup_mask) is int
             and type(outcome.stage) is str and 0<=outcome.cleanup_mask<=255)
        closed=frozenset(('held_parent_source_and_image','outer_private_job',
            'original_checker_suspended','three_originals_outer_membership',
            'actual_checker_original_exit','exact_child_terminal_and_pipes',
            'final_held_parent_bytes_and_watch','outer_originals_closed'))
        need(outcome.stage in closed)
        if not outcome.accepted:
            # Closed stage/mask only. No actual child raw stdout/stderr,
            # private source/image, path, process ID or screenshot output.
            print('Owned Stage C outer refusal: '+outcome.stage+'; cleanup mask '+str(outcome.cleanup_mask),flush=True)
            if outcome.stage=='three_originals_outer_membership':
                closed_observation=checked_outer_membership_observation(outcome.membership_diagnostic)
                if closed_observation is None:
                    print('Owned Stage C membership observation unavailable.',flush=True)
                else:
                    print('Owned Stage C membership observation: '+closed_observation,flush=True)
            stage='actual outer lifecycle refused; no positive evidence'
            need(False)
        need(outcome.stage=='outer_originals_closed' and outcome.cleanup_mask==0
             and type(outcome.binding) is wire.Binding and outcome.binding.valid()
             and outcome.binding.python_sha==python_sha
             and outcome.binding.checker_sha==checker_sha
             and outcome.binding.parent_seal_sha==parent_sha
             and type(outcome.roles) is tuple and len(outcome.roles)==3
             and type(outcome.child_end) is bytes and len(outcome.child_end)==256)
        child_end,_=_actual_stable_bytes(proof/'actual-child-terminal.receipt',256)
        need(child_end==outcome.child_end)
        # Hard outer 75s and inner 45s proof is already complete; this
        # separate passive parent post budget authorizes NO further role,
        # UI or process creation under the original job. Positive only while
        # bounded current source/image/ACL/source-module checks finish.
        passive_end=time.monotonic()+120.0
        stage='parent post-original exact current compiler/source and one ACL'
        current,rows,receipt=read_parent_actual_seal_local(parent_sha)
        need(current==body and receipt==parent_receipt
             and verify_actual_role_compile_local(current,rows)==seal_before
             and _actual_parent_fresh_compiler_state(False)==seal_before
             and time.monotonic()<passive_end)
        # Exactly one post ACL invocation, outside original cap4, after the
        # supervisor's authentic child/role exits, job accounting and checked
        # closes. Do not call compile-only final_fixed_roles_compile_only.
        run_fixed_stage_c_acl('post')
        need(_actual_parent_fresh_compiler_state(True)==seal_before)
        current,rows,receipt=read_parent_actual_seal_local(parent_sha)
        need(current==body and receipt==parent_receipt
             and verify_actual_role_compile_local(current,rows)==seal_before
             and time.monotonic()<passive_end)
        modules.verify_current()
        outer_raw=wire.outer_frame(outcome.binding,outcome.roles,child_end)
        binding,roles=wire.parse_outer_pair(outer_raw,child_end,python_sha,checker_sha,parent_sha)
        need(binding==outcome.binding and roles==outcome.roles)
    finally:
        modules.close()
    # Exclusive outer receipt only after every exact source module handle
    # checked close, complete authentic native outer result and parent post.
    stage='final parent current after source-module close'
    need(outer_raw is not None and child_end is not None
         and time.monotonic()<passive_end and _actual_parent_fresh_compiler_state(True)==seal_before)
    current,rows,receipt=read_parent_actual_seal_local(parent_sha)
    need(current==body and receipt==parent_receipt
         and verify_actual_role_compile_local(current,rows)==seal_before
         and _actual_stable_bytes(proof/'actual-child-terminal.receipt',256)[0]==child_end
         and time.monotonic()<passive_end)
    _write_fixed_actual_terminal('outer',outer_raw)
    need(time.monotonic()<passive_end)
    print('PASS: exact owned Stage C host and original outer lifecycle, current source/compiler images and one post ACL completed.',flush=True)

def final_actual_only_passive():
    # PARENT passive verifier only. Do not launch/import supervisor or host;
    # fixed outer wire pure parser, existing one-shot post receipt, full
    # current source/locked graph/compiler images and private copies only.
    global stage
    stage='final passive exact actual outer and child terminal receipts'
    seal=_actual_parent_fresh_compiler_state(True)
    raw,parent_receipt=_actual_stable_bytes(proof/'actual-parent-seal.json',4*1024*1024)
    parent_sha=bytes.fromhex(parent_receipt['sha256'])
    body,rows,measured=read_parent_actual_seal_local(parent_sha)
    need(measured==parent_receipt and verify_actual_role_compile_local(body,rows)==seal)
    child_end,child_receipt=_actual_stable_bytes(proof/'actual-child-terminal.receipt',256)
    outer_end,outer_receipt=_actual_stable_bytes(proof/'actual-outer-terminal.receipt',320)
    modules=FixedActualModules('final')
    try:
        wire=modules.load_final_wire()
        binding,roles=wire.parse_outer_pair(
            outer_end,child_end,bytes.fromhex(body['private']['python']['sha256']),
            bytes.fromhex(body['private']['checker']['sha256']),parent_sha)
        need(type(binding) is wire.Binding and binding.valid() and type(roles) is tuple and len(roles)==3)
        modules.verify_current()
    finally:
        modules.close()
    # Post ACL typed receipt already exists; never execute a second post.
    stage='final passive same source, role compiler and terminal files'
    need(_actual_parent_fresh_compiler_state(True)==seal)
    again,rows,measured=read_parent_actual_seal_local(parent_sha)
    need(again==body and measured==parent_receipt
         and verify_actual_role_compile_local(again,rows)==seal
         and _actual_stable_bytes(proof/'actual-child-terminal.receipt',256)==(child_end,child_receipt)
         and _actual_stable_bytes(proof/'actual-outer-terminal.receipt',320)==(outer_end,outer_receipt))
    print('PASS: final passive exact owned Stage C child/outer receipts and same current source, compiler images and existing post ACL.',flush=True)


phase=''
try:
    need(len(sys.argv) in (4,5))
    phase=sys.argv[2]
    need(phase in ('pre','metadata','rust','rust-failure','roles','actual-parent','actual-child','actual-final'))
    need((phase=='rust-failure' and len(sys.argv)==5) or (phase!='rust-failure' and len(sys.argv)==4))
    if phase=='actual-child':
        need(sys.flags.no_site==1)
    temp=physical(str(Path(os.environ['RUNNER_TEMP'])))
    proof=physical(str(Path(sys.argv[1])))
    need(proof.parent==temp and re.fullmatch(r'wgc-stage-c-role-compile\.[A-Za-z0-9]+',proof.name))
    owned_root=physical(str(Path(sys.argv[3])))
    need(owned_root.parent==temp and owned_root!=proof and re.fullmatch(r'wgc-stage-c-owned\.[A-Za-z0-9]+',owned_root.name))
    repo=physical(str(Path.cwd()))
    need(not proof.is_relative_to(repo) and not owned_root.is_relative_to(repo))
    app_manifest=physical(str(repo/'src-tauri'/'Cargo.toml'),True)
    preview_manifest=physical(str(repo/'src-tauri'/'windows-window-preview'/'Cargo.toml'),True)
    target_root=app_manifest.parent/'target'
    # Actual contained checker dispatch MUST precede any full Git/current,
    # metadata, config or compiler check. It is pure local + exactly one
    # fixed inner host; any exception exits silently nonzero.
    if phase=='actual-child':
        try:run_actual_child_pure()
        except BaseException:raise SystemExit(1) from None
        raise SystemExit(0)
    stage='sterile source and allowed output roots'
    config_gate()
    inventory_phase={'roles':'rust','rust-failure':'metadata','actual-parent':'rust','actual-final':'final'}.get(phase,phase)
    source_inventory(inventory_phase)
    if phase=='pre':
        need(not any(owned_root.iterdir()))
        verify_supported_actual_host_desktop()
        print('PASS: exact 837-file physical source, fresh output roots and passive supported hosted desktop; no role launched.')
    elif phase=='metadata':
        stage='exact locked Windows package graph'
        metadata()
        print('PASS: exact locked Windows-preview package graph; no product build.')
    elif phase=='rust':
        stage='fresh x64 GUI-subsystem Rust preview unit harness compile only'
        metadata()
        binary=inspect_harness()
        with (proof/'rust-harness-identity.json').open('x',encoding='utf-8') as f: json.dump(file_receipt(binary),f,sort_keys=True)
        print('PASS: actual fresh cfg(test) fixed-role Windows preview harness has native GUI subsystem 2; no Rust tests or executable run.')
    elif phase=='rust-failure':
        # Only invoked by the shell's original nonzero cargo status; never
        # a successful transition into Rust artifact, C# or copy acceptance.
        stage='bounded exact nonzero Rust compiler diagnostic receipt'
        need(re.fullmatch(r'[1-9][0-9]{0,2}',sys.argv[4]) and 1<=int(sys.argv[4])<=255)
        rc=int(sys.argv[4])
        meta_before=file_receipt(proof/'meta.json')
        m=metadata()
        diagnostic=classify_fixed_rust_compile_failure(rc,m)
        # Same current exact source and locked graph; optional target root
        # is failure-only, never used by successful rust/final acceptance.
        config_gate();source_inventory('metadata')
        need(file_receipt(proof/'meta.json')==meta_before and metadata()==m
             and file_receipt(proof/'meta.json')==meta_before)
        print('Rust compile failure receipt: '+json.dumps(diagnostic,sort_keys=True,separators=(',',':')),flush=True)
        raise SystemExit(1)
    elif phase=='roles':
        compile_fixed_roles_only()
    elif phase=='actual-parent':
        run_actual_parent_outer()
    elif phase=='actual-final':
        final_actual_only_passive()
    else:
        need(False)
except Exception:
    if phase=='actual-child':raise SystemExit(1) from None
    raise SystemExit('FAIL: '+stage) from None
