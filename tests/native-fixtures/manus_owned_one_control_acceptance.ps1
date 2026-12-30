# Fixed owned-only installed product acceptance. NONMERGE diagnostic.
# No target input, global capture, UIA desktop root, model, credentials, raw log or artifact.
param([Parameter(Mandatory=$true)][string]$FixturePath,
      [Parameter(Mandatory=$true)][string]$FixtureHash,
      [Parameter(Mandatory=$true)][string]$InstallerHash,
      [Parameter(Mandatory=$true)][string]$PrivateRoot)
$ErrorActionPreference='Stop'
$ProgressPreference='SilentlyContinue'
$stage='host'
$proof=[ordered]@{schema=1;host='not_run';install='not_run';profile='not_run';passive='not_run';empty='not_run';cancel='not_run';visual='not_run';invoke='not_run';stale='not_run';secret='not_run';cleanup='not_run';stage='host';predicate='not_run';result='blocked'}
$app=$null; $fixture=$null; $installer=$null; $old=$null; $appH=[IntPtr]::Zero
$native=@'
using System;
using System.Text;
using System.Drawing;
using System.Drawing.Imaging;
using System.Diagnostics;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Threading;

public static class OwnedManus {
 [StructLayout(LayoutKind.Sequential)] public struct Rect { public int Left,Top,Right,Bottom; public int W {get{return Right-Left;}} public int H{get{return Bottom-Top;}} }
 [StructLayout(LayoutKind.Sequential,CharSet=CharSet.Unicode)] struct Version { public uint Size,Major,Minor,Build,Platform; [MarshalAs(UnmanagedType.ByValTStr,SizeConst=128)] public string Csd; public ushort SpMajor,SpMinor,Suite; public byte Product,Reserved; }
 [DllImport("ntdll.dll")] static extern int RtlGetVersion(ref Version v);
 [DllImport("kernel32.dll")] static extern UInt32 GetProcessId(IntPtr p);
 [DllImport("kernel32.dll")] static extern bool GetProcessTimes(IntPtr p,out long birth,out long exit,out long kernel,out long user);
 [DllImport("kernel32.dll")] static extern uint WaitForSingleObject(IntPtr p,uint duration);
 [DllImport("kernel32.dll")] static extern bool TerminateProcess(IntPtr p,uint code);
 [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
 [DllImport("kernel32.dll")] static extern void SetLastError(uint error);
 [DllImport("user32.dll")] static extern IntPtr GetProcessWindowStation();
 [DllImport("user32.dll")] static extern IntPtr GetThreadDesktop(uint id);
 [DllImport("user32.dll")] static extern IntPtr OpenInputDesktop(uint flags,bool inherit,uint access);
 [DllImport("user32.dll")] static extern bool CloseDesktop(IntPtr desktop);
 [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern bool GetUserObjectInformation(IntPtr obj,int index,StringBuilder buffer,int size,out int needed);
 [DllImport("user32.dll")] static extern bool IsWindow(IntPtr h);
 [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
 [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
 [DllImport("user32.dll",EntryPoint="GetWindowLongPtrW",SetLastError=true)] static extern IntPtr GetWindowLongPtr(IntPtr h,int index);
 [DllImport("user32.dll")] static extern uint GetDpiForWindow(IntPtr h);
 [DllImport("user32.dll")] static extern IntPtr GetShellWindow();
 [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h,out uint pid);
 [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
 [DllImport("user32.dll")] public static extern IntPtr GetWindow(IntPtr h,uint cmd);
 [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h,out Rect r);
 [DllImport("user32.dll")] static extern IntPtr GetDlgItem(IntPtr h,int id);
 [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr h,StringBuilder b,int n);
 [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr h,StringBuilder b,int n);
 [DllImport("user32.dll",CharSet=CharSet.Unicode,EntryPoint="SendMessageTimeoutW")] static extern IntPtr ReadMsg(IntPtr h,uint m,IntPtr w,IntPtr l,uint f,uint t,out IntPtr result);
 [DllImport("user32.dll",CharSet=CharSet.Unicode,EntryPoint="SendMessageTimeoutW")] static extern IntPtr ReadString(IntPtr h,uint m,IntPtr w,StringBuilder l,uint f,uint t,out IntPtr result);
 [DllImport("user32.dll")] static extern bool PrintWindow(IntPtr h,IntPtr dc,uint flags);
 [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr h,int attr,out uint v,uint size);
 delegate bool EnumCallback(IntPtr h,IntPtr data);
 [DllImport("user32.dll")] static extern bool EnumDesktopWindows(IntPtr desktop,EnumCallback cb,IntPtr data);
 public sealed class Original : IDisposable {
   readonly Process p; readonly IntPtr h; public readonly uint Id; public readonly long Birth;
   readonly object sync=new object(); int ready,target,decoy; bool bad,stdoutEnd,stderrEnd;
   public int Ready {get{lock(sync)return ready;}} public int Target {get{lock(sync)return target;}} public int Decoy {get{lock(sync)return decoy;}} public bool Bad {get{lock(sync)return bad;}}
   void ReadBounded(System.IO.Stream input,bool isError,bool fixture){
     byte[] chunk=new byte[256];byte[] line=new byte[128];int total=0,used=0;int cap=fixture?8192:65536;
     try{
       while(true){
         int n=input.Read(chunk,0,Math.Min(chunk.Length,cap-total+1));
         if(n==0)break;
         total+=n;if(total>cap){lock(sync)bad=true;break;}
         if(!fixture)continue;
         if(isError){lock(sync)bad=true;break;}
         for(int i=0;i<n;i++){
           byte b=chunk[i];
           if(b==10){
             string eventName=Encoding.ASCII.GetString(line,0,used);used=0;
             lock(sync){
               if(eventName=="fixture-ready"&&ready==0&&target==0&&decoy==0)ready=1;
               else if(eventName=="effect target count=1"&&ready==1&&target==0)target=1;
               else if(eventName=="effect decoy count=1"&&ready==1&&decoy==0)decoy=1;
               else bad=true;
             }
           }else if(b<32||b>126||used>=line.Length){lock(sync)bad=true;return;}
           else line[used++]=b;
         }
       }
       if(fixture&&used!=0)lock(sync)bad=true;
     }catch{lock(sync)bad=true;}
     finally{
       Array.Clear(chunk,0,chunk.Length);Array.Clear(line,0,line.Length);
       try{input.Dispose();}catch{lock(sync)bad=true;}
       lock(sync){if(isError)stderrEnd=true;else stdoutEnd=true;}
     }
   }
   public Original(ProcessStartInfo si,bool stream) {
     p=new Process(); p.StartInfo=si;
     if(!si.RedirectStandardOutput||!si.RedirectStandardError||!p.Start())throw new InvalidOperationException("start");
     h=p.Handle; Id=(uint)p.Id;
     long x,y,z,b;
     if(GetProcessId(h)!=Id||!GetProcessTimes(h,out b,out x,out y,out z)||b<=0)throw new InvalidOperationException("birth");
     Birth=b;
     System.IO.Stream stdout=p.StandardOutput.BaseStream,stderr=p.StandardError.BaseStream;
     Thread t1=new Thread(delegate(){ReadBounded(stdout,false,stream);});t1.IsBackground=true;t1.Start();
     Thread t2=new Thread(delegate(){ReadBounded(stderr,true,stream);});t2.IsBackground=true;t2.Start();
   }
   public bool Identity(){long b,x,y,z;return GetProcessId(h)==Id&&GetProcessTimes(h,out b,out x,out y,out z)&&b==Birth;}
   public bool Live(){return Identity()&&WaitForSingleObject(h,0)==258;}
   public bool Exited(){return Identity()&&WaitForSingleObject(h,0)==0;}
   public IntPtr Main(){if(!Live())return IntPtr.Zero;p.Refresh();return p.MainWindowHandle;}
   public int ExitCode(){if(!Exited())throw new InvalidOperationException("exit");return p.ExitCode;}
   public bool WaitExit(uint ms){return Identity()&&WaitForSingleObject(h,ms)==0&&Identity();}
   public bool Stop(){if(!Identity())return false;if(Live()&&!TerminateProcess(h,1))return false;return WaitExit(5000);}
   public bool EndedStreams(){lock(sync)return stdoutEnd&&stderrEnd;}
   public void Dispose(){p.Dispose();}
 }
 public static int Host(){
   Version v=new Version();v.Size=(uint)Marshal.SizeOf(typeof(Version));if(RtlGetVersion(ref v)!=0||v.Major!=10||v.Build<26100)return 0;
   if(!Environment.UserInteractive||Process.GetCurrentProcess().SessionId==0||!Desktop())return 0;
   return v.Product==1?1:2;
 }
 static string ObjectName(IntPtr h){int n;StringBuilder b=new StringBuilder(128);return h!=IntPtr.Zero&&GetUserObjectInformation(h,2,b,256,out n)?b.ToString():"";}
 static bool Desktop(){IntPtr input=OpenInputDesktop(0,false,1);if(input==IntPtr.Zero)return false;try{return ObjectName(GetProcessWindowStation())=="WinSta0"&&ObjectName(GetThreadDesktop(GetCurrentThreadId()))=="Default"&&ObjectName(input)=="Default";}finally{if(!CloseDesktop(input))throw new InvalidOperationException("desktop close");}}
 public static bool Own(IntPtr h,Original p){uint id;return p!=null&&p.Live()&&h!=IntPtr.Zero&&IsWindow(h)&&GetWindowThreadProcessId(h,out id)!=0&&id==p.Id&&p.Live();}
 public static bool Gone(IntPtr h){return h!=IntPtr.Zero&&!IsWindow(h);}
 public static bool Visible(IntPtr h,Original p){return Own(h,p)&&IsWindowVisible(h)&&!IsIconic(h);}
 public static bool Dpi96(IntPtr h,Original p){return Own(h,p)&&GetDpiForWindow(h)==96&&Own(h,p);}
 // windows-capture 2.0.1 window.rs is_valid checks these affirmative style exclusions.
 // Only unknown visible scalar eligibility is observed, never foreign title/class/geometry/UIA/process-open.
 enum StyleGate { Excluded,Ordinary,Uncertain }
 static bool TryStyle(IntPtr h,int index,out long value){
   value=0;if(!IsWindow(h))return false;
   SetLastError(0);IntPtr result=GetWindowLongPtr(h,index);int error=Marshal.GetLastWin32Error();
   if(result==IntPtr.Zero&&error!=0)return false;
   value=result.ToInt64();return IsWindow(h);
 }
 static StyleGate UnknownStyle(IntPtr h){
   uint pid0,pid1;uint thread0=GetWindowThreadProcessId(h,out pid0);
   if(thread0==0||pid0==0)return StyleGate.Uncertain;
   long ex,style,exAfter,styleAfter;
   if(!TryStyle(h,-20,out ex)||!TryStyle(h,-16,out style))return StyleGate.Uncertain;
   // Do not skip from zero/error, a failed geometry call, a class guess or an unknown process.
   if((ex&0x80L)==0&&(style&0x40000000L)==0)return StyleGate.Ordinary;
   if(!TryStyle(h,-20,out exAfter)||!TryStyle(h,-16,out styleAfter))return StyleGate.Uncertain;
   uint thread1=GetWindowThreadProcessId(h,out pid1);
   if(thread1!=thread0||pid1!=pid0||!IsWindow(h)||exAfter!=ex||styleAfter!=style)return StyleGate.Uncertain;
   return StyleGate.Excluded;
 }
 public sealed class CatalogRefused : InvalidOperationException {
   public readonly string Code;
   public CatalogRefused(string code):base("owned catalog refused"){Code=code;}
 }
 public static IntPtr[] Catalog(Original app,Original fixture){
   if(!Desktop())throw new CatalogRefused("catalog_desktop");
   if(!app.Live()||(fixture!=null&&!fixture.Live()))throw new CatalogRefused("catalog_liveness");
   IntPtr d=OpenInputDesktop(0,false,1);if(d==IntPtr.Zero)throw new CatalogRefused("catalog_open_desktop");
   List<IntPtr> own=new List<IntPtr>();string refusal=null;int n=0;IntPtr shell=GetShellWindow();
   try{
    EnumCallback cb=delegate(IntPtr h,IntPtr arg) {
     try {
      if(++n>512){refusal="catalog_enum_bound";return false;}
      if(!IsWindowVisible(h)||IsIconic(h)||h==shell)return true;
      uint cloak;
      if(DwmGetWindowAttribute(h,14,out cloak,4)==0&&cloak!=0)return true;
      if(!Own(h,app)&&!Own(h,fixture)){
        StyleGate eligibility=UnknownStyle(h);
        if(eligibility==StyleGate.Excluded)return true;
        refusal=eligibility==StyleGate.Ordinary?"catalog_unknown_eligible":"catalog_style_uncertain";
        return false;
      }
      own.Add(h);return true;
     } catch { refusal="catalog_callback";return false; }
    };
    bool enumerated=EnumDesktopWindows(d,cb,IntPtr.Zero);GC.KeepAlive(cb);
    if(refusal!=null)throw new CatalogRefused(refusal);
    if(!enumerated)throw new CatalogRefused("catalog_enum");
    if(!Desktop())throw new CatalogRefused("catalog_desktop_changed");
    if(!app.Live()||(fixture!=null&&!fixture.Live()))throw new CatalogRefused("catalog_liveness");
    return own.ToArray();
   }finally{if(!CloseDesktop(d))throw new CatalogRefused("catalog_close");}
 }
 public static string Title(IntPtr h,Original p){if(!Own(h,p))throw new InvalidOperationException("owner");StringBuilder b=new StringBuilder(256);int n=GetWindowText(h,b,256);if(n<0||n>=255||!Own(h,p))throw new InvalidOperationException("title");return b.ToString();}
 public static string Class(IntPtr h,Original p){if(!Own(h,p))throw new InvalidOperationException("owner");StringBuilder b=new StringBuilder(128);if(GetClassName(h,b,128)<=0||!Own(h,p))throw new InvalidOperationException("class");return b.ToString();}
 public static Rect Bounds(IntPtr h,Original p){Rect r;if(!Visible(h,p)||!GetWindowRect(h,out r)||r.W<=0||r.H<=0||!Own(h,p))throw new InvalidOperationException("bounds");return r;}
 public static bool Contains(Rect a,Rect b){return b.Left>=a.Left&&b.Top>=a.Top&&b.Right<=a.Right&&b.Bottom<=a.Bottom;}
 public static bool Overlap(Rect a,Rect b){return a.Left<b.Right&&b.Left<a.Right&&a.Top<b.Bottom&&b.Top<a.Bottom;}
 public static bool Above(IntPtr top,IntPtr low,Original p){if(!Own(top,p)||!Own(low,p))return false;IntPtr cur=GetWindow(low,3);for(int i=0;i<512&&cur!=IntPtr.Zero;i++,cur=GetWindow(cur,3))if(cur==top)return Own(top,p)&&Own(low,p);return false;}
 public static IntPtr Child(IntPtr h,Original p,int id){if(!Own(h,p))throw new InvalidOperationException("owner");IntPtr c=GetDlgItem(h,id);if(!Visible(c,p))throw new InvalidOperationException("child");return c;}
 // The only fixture text allowed is fixed Name (ID1) or counter (ID4), or fixed public marker (102).
 public static string FixtureText(IntPtr root,Original p,int id){
   if(id!=1&&id!=4&&id!=102)throw new InvalidOperationException("field");
   IntPtr c=Child(root,p,id);StringBuilder b=new StringBuilder(128);IntPtr r;
   if(ReadString(c,13,(IntPtr)128,b,2,500,out r)==IntPtr.Zero||r.ToInt64()<0||r.ToInt64()>=127||!Own(c,p))throw new InvalidOperationException("text");
   return b.ToString();
 }
 static IntPtr List(IntPtr modal,Original p){IntPtr h=Child(modal,p,2001);if(Class(h,p)!="ListBox")throw new InvalidOperationException("list");return h;}
 static int ListNum(IntPtr h,Original p,uint m,int row){IntPtr r;if(!Own(h,p)||ReadMsg(h,m,(IntPtr)row,IntPtr.Zero,2,500,out r)==IntPtr.Zero||!Own(h,p))throw new InvalidOperationException("list");return checked((int)r.ToInt64());}
 public static int Selection(IntPtr modal,Original p){return ListNum(List(modal,p),p,0x188,0);}
 public static string[] Rows(IntPtr modal,Original p){
   IntPtr h=List(modal,p);int n=ListNum(h,p,0x18b,0);if(n<1||n>16)throw new InvalidOperationException("rows");
   List<string> rows=new List<string>();
   for(int i=0;i<n;i++){int len=ListNum(h,p,0x18a,i);if(len<1||len>511)throw new InvalidOperationException("row");
    StringBuilder b=new StringBuilder(len+1);IntPtr r;if(ReadString(h,0x189,(IntPtr)i,b,2,500,out r)==IntPtr.Zero||r.ToInt64()!=len||!Own(h,p))throw new InvalidOperationException("row");
    rows.Add(b.ToString());}
   return rows.ToArray();
 }
 public static Rect ElementBounds(double x,double y,double w,double h){
   if(Double.IsNaN(x)||Double.IsNaN(y)||Double.IsNaN(w)||Double.IsNaN(h)||w<1||h<1||w>2000||h>1500||x<0||y<0||x>10000||y>10000)throw new InvalidOperationException("element bounds");
   Rect r=new Rect();r.Left=(int)Math.Ceiling(x);r.Top=(int)Math.Ceiling(y);r.Right=(int)Math.Floor(x+w);r.Bottom=(int)Math.Floor(y+h);
   return r;
 }
 public static Bitmap CropOwnedApp(IntPtr hwnd,Original app,Rect part){
   if(!Desktop()||GetForegroundWindow()!=hwnd||!Visible(hwnd,app))throw new InvalidOperationException("foreground");
   Rect outer=Bounds(hwnd,app);
   if(!Contains(outer,part)||outer.W>4096||outer.H>2160||part.W<64||part.H<32)throw new InvalidOperationException("crop");
   using(Bitmap b=new Bitmap(outer.W,outer.H,PixelFormat.Format32bppArgb)){
     using(Graphics g=Graphics.FromImage(b)){IntPtr dc=g.GetHdc();try{if(!PrintWindow(hwnd,dc,2))throw new InvalidOperationException("render");}finally{g.ReleaseHdc(dc);}}
     Rect after=Bounds(hwnd,app);
     if(after.Left!=outer.Left||after.Top!=outer.Top||after.Right!=outer.Right||after.Bottom!=outer.Bottom||GetForegroundWindow()!=hwnd||!Desktop())throw new InvalidOperationException("moved");
     return b.Clone(new Rectangle(part.Left-outer.Left,part.Top-outer.Top,part.W,part.H),PixelFormat.Format32bppArgb);
   }
 }
 public static byte[] Pixels(Bitmap b) {
   BitmapData d=b.LockBits(new Rectangle(0,0,b.Width,b.Height),ImageLockMode.ReadOnly,PixelFormat.Format32bppArgb);
   try{if(d.Stride!=b.Width*4)throw new InvalidOperationException("stride");byte[] pixels=new byte[d.Stride*b.Height];Marshal.Copy(d.Scan0,pixels,0,pixels.Length);return pixels;}finally{b.UnlockBits(d);}
 }
}
'@
function Require($ok) { if (-not $ok) { throw 'owned acceptance condition refused' } }
function Wait-Value([scriptblock]$probe,[int]$seconds=12) {
  $watch=[Diagnostics.Stopwatch]::StartNew()
  do { $v=& $probe; if ($null -ne $v -and $v -ne $false) { return $v }; Start-Sleep -Milliseconds 100 } while ($watch.Elapsed.TotalSeconds -lt $seconds)
  throw 'bounded observation expired'
}
function Start-Owned([string]$path,[string]$arguments,[bool]$stream,[string]$expectedHash) {
  Require ($expectedHash -cmatch '^[A-F0-9]{64}$')
  $absolute=[IO.Path]::GetFullPath($path);Require ($absolute -ceq $path)
  $item=Get-Item -LiteralPath $absolute
  Require (-not $item.PSIsContainer -and -not ($item.Attributes -band [IO.FileAttributes]::ReparsePoint))
  $parent=$item.Directory
  while($null -ne $parent){Require (-not ($parent.Attributes -band [IO.FileAttributes]::ReparsePoint));$parent=$parent.Parent}
  # Exact same-run image held read-only/deny-write/delete throughout CreateProcess.
  $locked=[IO.File]::Open($absolute,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::Read)
  $sha=[Security.Cryptography.SHA256]::Create()
  try {
    Require ([BitConverter]::ToString($sha.ComputeHash($locked)).Replace('-','') -ceq $expectedHash)
    $s=New-Object Diagnostics.ProcessStartInfo
    $s.FileName=$absolute; $s.Arguments=$arguments; $s.UseShellExecute=$false; $s.WorkingDirectory=$PrivateRoot
    $s.CreateNoWindow=$true; $s.RedirectStandardOutput=$true; $s.RedirectStandardError=$true
    $s.EnvironmentVariables.Clear()
    $names=@('PATH','PATHEXT','SystemRoot','WINDIR','ComSpec','TEMP','TMP','USERPROFILE','HOME','USERNAME','USERDOMAIN','LOCALAPPDATA','APPDATA','ProgramData','ProgramFiles','ProgramFiles(x86)','CommonProgramFiles','CommonProgramFiles(x86)','SystemDrive','PROCESSOR_ARCHITECTURE','PROCESSOR_IDENTIFIER','NUMBER_OF_PROCESSORS','OS','SESSIONNAME','HOMEDRIVE','HOMEPATH','PUBLIC','WEBVIEW2_USER_DATA_FOLDER','WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS')
    foreach($key in $names){$value=[Environment]::GetEnvironmentVariable($key);if($null -ne $value){$s.EnvironmentVariables[$key]=$value}}
    if($stream){$s.EnvironmentVariables['MANUS_FREEFALL_INVOKE_FIXTURE']='1'}
    return [OwnedManus+Original]::new($s,$stream)
  } finally {$sha.Dispose();$locked.Dispose()}
}
function Nsis-PayloadHash([string]$file) {
  $binary=[IO.File]::ReadAllBytes($file); $original='__TAURI_BUNDLE_TYPE_VAR_UNK'
  $replacement=[Text.Encoding]::ASCII.GetBytes('__TAURI_BUNDLE_TYPE_VAR_NSS')
  $asText=[Text.Encoding]::GetEncoding(28591).GetString($binary)
  $offset=$asText.IndexOf($original,[StringComparison]::Ordinal)
  Require ($offset -ge 0 -and $offset -eq $asText.LastIndexOf($original,[StringComparison]::Ordinal) -and $original.Length -eq $replacement.Length)
  [Buffer]::BlockCopy($replacement,0,$binary,$offset,$replacement.Length)
  $hash=[Security.Cryptography.SHA256]::Create()
  try { return [BitConverter]::ToString($hash.ComputeHash($binary)).Replace('-','') } finally { $hash.Dispose(); [Array]::Clear($binary,0,$binary.Length) }
}
function Exact-Element($root,[string]$name,$type,[bool]$allowMissing=$false) {
  $checks=@([Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::NameProperty,$name))
  if($null -ne $type){ $checks+= [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::ControlTypeProperty,$type) }
  $cond=if($checks.Count -eq 1){$checks[0]}else{[Windows.Automation.AndCondition]::new([Windows.Automation.Condition[]]$checks)}
  $found=$root.FindAll([Windows.Automation.TreeScope]::Descendants,$cond)
  Require ($found.Count -le 1)
  if($found.Count -eq 0) { if($allowMissing){return}; throw 'expected owned control not present' }
  return $found.Item(0)
}
function Await-Element($root,[string]$name,$type,[int]$seconds=12) {
  Wait-Value { $e=Exact-Element $root $name $type $true; if($null -ne $e -and -not $e.Current.IsOffscreen){$e} } $seconds
}
function App-Root {
  Require ([OwnedManus]::Visible($appH,$app) -and [OwnedManus]::Dpi96($appH,$app))
  $e=[Windows.Automation.AutomationElement]::FromHandle($appH)
  Require ($e.Current.ProcessId -eq $app.Id -and $e.Current.Name -eq 'Manus Agent' -and -not $e.Current.IsOffscreen)
  return $e
}
function Read-Catalog {
  $script:proof.predicate='catalog_native'
  try { return [OwnedManus]::Catalog($app,$fixture) }
  catch {
    # Only closed native refusal code; never reflect exception messages, identities or metadata.
    $errorNode=$_.Exception
    for($i=0;$i -lt 8 -and $null -ne $errorNode;$i++){
      if($errorNode -is [OwnedManus+CatalogRefused]){
        $code=$errorNode.Code
        if($code -cin @('catalog_desktop','catalog_liveness','catalog_open_desktop','catalog_enum_bound','catalog_unknown_eligible','catalog_style_uncertain','catalog_enum','catalog_desktop_changed','catalog_close','catalog_callback')){$script:proof.predicate=$code}
        break
      }
      $errorNode=$errorNode.InnerException
    }
    throw 'owned catalog refused'
  }
}
function Check-Catalog([IntPtr]$modal=[IntPtr]::Zero,[bool]$requireForeground=$true) {
  $script:proof.predicate='catalog_stream'
  Require (-not $app.Bad -and ($null -eq $fixture -or -not $fixture.Bad))
  $actual=@(Read-Catalog)
  $expected=@($appH)
  if($null -ne $fixture) { $expected+=@($script:targetH,$script:decoyH) }
  if($modal -ne [IntPtr]::Zero){$expected+=@($modal)}
  $script:proof.predicate='catalog_expected_set'
  Require ($actual.Count -eq $expected.Count -and @($expected|Where-Object {$_ -notin $actual}).Count -eq 0)
  if($requireForeground) {
    $script:proof.predicate='catalog_foreground'
    $foreground=if($modal -ne [IntPtr]::Zero){$modal}else{$appH}
    Require ([OwnedManus]::GetForegroundWindow() -eq $foreground)
  }
  $script:proof.predicate='none'
}
function Assert-Ancestry($element,$root) {
  $node=$element
  for($i=0;$i -lt 64 -and $null -ne $node;$i++){
    if([Windows.Automation.Automation]::Compare($node,$root)){return}
    $node=[Windows.Automation.TreeWalker]::RawViewWalker.GetParent($node)
  }
  throw 'current exact own root ancestry refused'
}
function No-Cover($e,[IntPtr]$root) {
  Require (-not $e.Current.IsOffscreen)
  $bounds=$e.Current.BoundingRectangle
  $r=[OwnedManus]::ElementBounds($bounds.X,$bounds.Y,$bounds.Width,$bounds.Height)
  Require ([OwnedManus]::Contains([OwnedManus]::Bounds($root,$app),$r))
  if($null -ne $fixture) { Require (-not [OwnedManus]::Overlap([OwnedManus]::Bounds($script:decoyH,$fixture),$r)) }
}
function Press-App([string]$name) {
  Check-Catalog
  $script:proof.predicate='app_lookup'
  $e=Wait-Value { $candidate=Exact-Element (App-Root) $name ([Windows.Automation.ControlType]::Button) $true; if($null -ne $candidate -and -not $candidate.Current.IsOffscreen -and $candidate.Current.IsEnabled){$candidate} }
  Require $e.Current.IsEnabled
  $script:proof.predicate='app_coverage';No-Cover $e $appH
  Check-Catalog
  $script:proof.predicate='app_current_identity'
  $currentRoot=App-Root;$current=Exact-Element $currentRoot $name ([Windows.Automation.ControlType]::Button)
  Require ([Windows.Automation.Automation]::Compare($e,$current) -and $current.Current.IsEnabled)
  $script:proof.predicate='app_ancestry';Assert-Ancestry $current $currentRoot
  $script:proof.predicate='app_coverage';No-Cover $current $appH
  Check-Catalog
  $script:proof.predicate='app_invoke'
  $current.GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke()
  $script:proof.predicate='none'
}
function Wait-App {
  $script:proof.predicate='app_wait_foreground'
  [void](Wait-Value { if([OwnedManus]::Visible($appH,$app) -and [OwnedManus]::GetForegroundWindow() -eq $appH){$true} })
  Check-Catalog
}
function Modal([string]$title) {
  $h=Wait-Value {
    $fg=[OwnedManus]::GetForegroundWindow()
    if($fg -ne $appH -and [OwnedManus]::Own($fg,$app) -and [OwnedManus]::GetWindow($fg,4) -eq $appH) {
      if([OwnedManus]::Title($fg,$app) -eq $title -and [OwnedManus]::Class($fg,$app) -eq '#32770'){$fg}
    }
  }
  Check-Catalog $h
  return $h
}
function Native-Button([IntPtr]$modal,[int]$id,[string]$name) {
  Check-Catalog $modal
  $hwnd=[OwnedManus]::Child($modal,$app,$id)
  Require ([OwnedManus]::Class($hwnd,$app) -ieq 'Button')
  $e=[Windows.Automation.AutomationElement]::FromHandle($hwnd)
  Require ($e.Current.ProcessId -eq $app.Id -and [IntPtr]$e.Current.NativeWindowHandle -eq $hwnd -and $e.Current.Name -eq $name -and $e.Current.ControlType -eq [Windows.Automation.ControlType]::Button)
  $modalRoot=[Windows.Automation.AutomationElement]::FromHandle($modal)
  Require ($modalRoot.Current.ProcessId -eq $app.Id -and [IntPtr]$modalRoot.Current.NativeWindowHandle -eq $modal)
  Assert-Ancestry $e $modalRoot;No-Cover $e $modal
  return $e
}
function Press-Native([IntPtr]$modal,[int]$id,[string]$name) {
  $e=Native-Button $modal $id $name
  Require $e.Current.IsEnabled
  Check-Catalog $modal
  $fresh=Native-Button $modal $id $name
  Require ([Windows.Automation.Automation]::Compare($e,$fresh) -and $fresh.Current.IsEnabled)
  Check-Catalog $modal
  $fresh.GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke()
}
function Select-Row([IntPtr]$modal,[string]$label,[int]$index) {
  Check-Catalog $modal
  Require ([OwnedManus]::Selection($modal,$app) -eq -1)
  $list=[Windows.Automation.AutomationElement]::FromHandle([OwnedManus]::Child($modal,$app,2001))
  Require ([OwnedManus]::Dpi96($modal,$app))
  Require ($list.Current.ProcessId -eq $app.Id -and $list.Current.ControlType -eq [Windows.Automation.ControlType]::List)
  No-Cover $list $modal
  $selection=$list.GetCurrentPattern([Windows.Automation.SelectionPattern]::Pattern)
  Require (-not $selection.Current.CanSelectMultiple -and $selection.Current.GetSelection().Count -eq 0)
  $row=Exact-Element $list $label ([Windows.Automation.ControlType]::ListItem)
  Require ($row.Current.ProcessId -eq $app.Id -and $row.Current.IsEnabled)
  No-Cover $row $modal
  $item=$row.GetCurrentPattern([Windows.Automation.SelectionItemPattern]::Pattern)
  Require (-not $item.Current.IsSelected -and [Windows.Automation.Automation]::Compare($item.Current.SelectionContainer,$list))
  Check-Catalog $modal
  $freshList=[Windows.Automation.AutomationElement]::FromHandle([OwnedManus]::Child($modal,$app,2001))
  $freshRow=Exact-Element $freshList $label ([Windows.Automation.ControlType]::ListItem)
  $modalRoot=[Windows.Automation.AutomationElement]::FromHandle($modal)
  Require ([Windows.Automation.Automation]::Compare($freshList,$list) -and [Windows.Automation.Automation]::Compare($freshRow,$row) -and $freshRow.Current.IsEnabled)
  Assert-Ancestry $freshList $modalRoot;Assert-Ancestry $freshRow $freshList;No-Cover $freshRow $modal
  $freshItem=$freshRow.GetCurrentPattern([Windows.Automation.SelectionItemPattern]::Pattern)
  Require (-not $freshItem.Current.IsSelected -and [Windows.Automation.Automation]::Compare($freshItem.Current.SelectionContainer,$freshList))
  Check-Catalog $modal
  $freshItem.Select()
  $selected=$selection.Current.GetSelection()
  Require ($selected.Count -eq 1 -and [Windows.Automation.Automation]::Compare($selected[0],$row) -and $item.Current.IsSelected -and [OwnedManus]::Selection($modal,$app) -eq $index)
  Require (@([OwnedManus]::Rows($modal,$app))[$index] -ceq $label)
}
function Exact-Fixture {
  Require ($fixture.Live() -and $fixture.Ready -eq 1 -and -not $fixture.Bad -and [OwnedManus]::Dpi96($script:targetH,$fixture) -and [OwnedManus]::Dpi96($script:decoyH,$fixture))
  $a=[OwnedManus]::Bounds($script:targetH,$fixture); $b=[OwnedManus]::Bounds($script:decoyH,$fixture)
  Require ($a.Left -eq 120 -and $a.Top -eq 180 -and $a.W -eq 440 -and $a.H -eq 200 -and $b.Left -eq 120 -and $b.Top -eq 40 -and $b.W -eq 440 -and $b.H -eq 200)
  Require ([OwnedManus]::Above($script:decoyH,$script:targetH,$fixture))
  $name=[OwnedManus]::Bounds([OwnedManus]::Child($script:targetH,$fixture,1),$fixture)
  $button=[OwnedManus]::Bounds([OwnedManus]::Child($script:targetH,$fixture,3),$fixture)
  $count=[OwnedManus]::Bounds([OwnedManus]::Child($script:targetH,$fixture,4),$fixture)
  $marker=[OwnedManus]::Bounds([OwnedManus]::Child($script:decoyH,$fixture,102),$fixture)
  Require ([OwnedManus]::Contains($b,$name) -and [OwnedManus]::Contains($a,$marker) -and [OwnedManus]::Contains($b,$marker) -and -not [OwnedManus]::Overlap($b,$button) -and -not [OwnedManus]::Overlap($b,$count))
  Require ([OwnedManus]::Class([OwnedManus]::Child($script:targetH,$fixture,1),$fixture) -ieq 'Edit' -and [OwnedManus]::Class([OwnedManus]::Child($script:targetH,$fixture,3),$fixture) -ieq 'Button' -and [OwnedManus]::Class([OwnedManus]::Child($script:decoyH,$fixture,3),$fixture) -ieq 'Button')
  Require ([OwnedManus]::FixtureText($script:targetH,$fixture,1) -ceq 'fixture-target' -and [OwnedManus]::FixtureText($script:decoyH,$fixture,1) -ceq 'fixture-decoy' -and [OwnedManus]::FixtureText($script:decoyH,$fixture,102) -ceq 'DECOY COVER MARKER')
}
function Start-Fixture {
  $script:spawnUnverified=$true
  $script:fixture=Start-Owned $FixturePath '' $true $FixtureHash
  $script:spawnUnverified=$false
  [void](Wait-Value { if($fixture.Bad -or -not $fixture.Live()){throw 'fixture failed'}; $fixture.Ready -eq 1 } 8)
  # Before learning any titles: every visible eligible handle must be retained own membership.
  $owned=@(Read-Catalog);$script:proof.predicate='catalog_expected_set'; Require ($owned.Count -eq 3 -and $appH -in $owned)
  $script:proof.predicate='none'
  $script:targetH=[IntPtr]::Zero; $script:decoyH=[IntPtr]::Zero
  foreach($h in $owned) {
    if($h -eq $appH){continue}
    Require ([OwnedManus]::Own($h,$fixture) -and [OwnedManus]::Class($h,$fixture) -ceq 'ManusFreefallInvokeFixture')
    $title=[OwnedManus]::Title($h,$fixture)
    switch -CaseSensitive ($title) {
      'MANUS FREEFALL INVOKE TARGET' { Require ($script:targetH -eq [IntPtr]::Zero); $script:targetH=$h }
      'MANUS FREEFALL INVOKE DECOY' { Require ($script:decoyH -eq [IntPtr]::Zero); $script:decoyH=$h }
      default { throw 'unexpected owned top-level window' }
    }
  }
  Require ($script:targetH -ne [IntPtr]::Zero -and $script:decoyH -ne [IntPtr]::Zero -and $script:targetH -ne $script:decoyH)
  Exact-Fixture; Check-Catalog; Counts 0
}
function Counts([int]$expected) {
  Exact-Fixture
  Require ([OwnedManus]::FixtureText($script:targetH,$fixture,4) -ceq ('target count: '+$expected) -and [OwnedManus]::FixtureText($script:decoyH,$fixture,4) -ceq 'decoy count: 0' -and $fixture.Target -eq $expected -and $fixture.Decoy -eq 0 -and -not $fixture.Bad)
}
function Quiet-Counts([int]$expected) { $watch=[Diagnostics.Stopwatch]::StartNew(); do{ Counts $expected; Start-Sleep -Milliseconds 75 }while($watch.ElapsedMilliseconds -lt 500) }
$previewTitle='Manus '+[char]0x00b7+' Windows window preview'
$reviewTitle='Manus '+[char]0x00b7+' Review one control'
$targetLabel='MANUS FREEFALL INVOKE TARGET  (440 '+[char]0x00d7+' 200, position 120, 180)'
$decoyLabel='MANUS FREEFALL INVOKE DECOY  (440 '+[char]0x00d7+' 200, position 120, 40)'
$reviewLabel='Window: MANUS FREEFALL INVOKE TARGET  |  Button: Press me'
$controlName='Review one control in this window'
$receiptReturned='One approved control request returned. The app change is not verified. Choose a fresh snapshot to inspect it.'
$receiptCancelled='Control review cancelled. No control action was confirmed.'
$receiptRefused='No control action was confirmed. Choose a new window to review again.'
$receiptUncertain='The control request result is uncertain. An issued request cannot be undone. Do not retry automatically.'
function Take-Still([bool]$control,[int]$count) {
  Counts $count; Check-Catalog
  if($control){Press-App 'Choose a window for one control review'}else{Press-App 'Choose a Windows window (11 24H2+)'}
  $m=Modal $previewTitle
  $rows=@([OwnedManus]::Rows($m,$app))
  Require ($rows.Count -eq 2 -and $targetLabel -cin $rows -and $decoyLabel -cin $rows -and [OwnedManus]::Selection($m,$app) -eq -1)
  $index=[Array]::IndexOf($rows,$targetLabel); Require ($index -ge 0)
  Select-Row $m $targetLabel $index
  Press-Native $m 1 'Take one snapshot'
  Wait-App
  $image=Await-Element (App-Root) 'Local snapshot of the chosen window' $imageType 12
  No-Cover $image $appH
  Counts $count
  return $image
}
function Open-Review {
  Press-App $controlName
  $m=Modal $reviewTitle
  $rows=@([OwnedManus]::Rows($m,$app))
  # Exact sole eligible selected-root Button, excluding sibling, editable, password or unknown value.
  Require ($rows.Count -eq 1 -and $rows[0] -ceq $reviewLabel -and [OwnedManus]::Selection($m,$app) -eq -1)
  $script:proof.secret='sole_exact_row'
  return $m
}
function Control-Receipt([string[]]$allowed) {
  Wait-App
  $actual=Wait-Value {
    $root=App-Root
    foreach($name in @($receiptReturned,$receiptCancelled,$receiptRefused,$receiptUncertain)) {
      $e=Exact-Element $root $name $null $true
      if($null -ne $e -and -not $e.Current.IsOffscreen) { $name; return }
    }
  } 12
  # Never auto-retry an uncertain result.
  if($actual -ceq $receiptUncertain) { $script:proof.invoke='uncertain'; throw 'uncertain product result' }
  Require ($actual -cin $allowed)
  $root=App-Root
  Require ($null -eq (Exact-Element $root $controlName $buttonType $true) -and $null -eq (Exact-Element $root 'Local snapshot of the chosen window' $imageType $true))
  return $actual
}
function Observe-Canvas($image,[int]$count) {
  # One still of exactly the owned foreground installed Manus HWND, never desktop or fixture capture.
  # Local in-memory WinRT OCR of the visible canvas only; no raw text/frame escapes.
  $bitmap=$null;$writer=$null;$software=$null;$buffer=$null;$pixelBytes=$null
  try {
    Check-Catalog; Exact-Fixture; No-Cover $image $appH
    $b=$image.Current.BoundingRectangle
    $r=[OwnedManus]::ElementBounds($b.X,$b.Y,$b.Width,$b.Height)
    $bitmap=[OwnedManus]::CropOwnedApp($appH,$app,$r)
    Check-Catalog; Exact-Fixture
    Add-Type -AssemblyName System.Runtime.WindowsRuntime
    $null=[Windows.Globalization.Language,Windows.Globalization,ContentType=WindowsRuntime]
    $null=[Windows.Media.Ocr.OcrEngine,Windows.Foundation,ContentType=WindowsRuntime]
    $null=[Windows.Media.Ocr.OcrResult,Windows.Foundation,ContentType=WindowsRuntime]
    $null=[Windows.Storage.Streams.DataWriter,Windows.Storage.Streams,ContentType=WindowsRuntime]
    $null=[Windows.Graphics.Imaging.SoftwareBitmap,Windows.Graphics.Imaging,ContentType=WindowsRuntime]
    $null=[Windows.Graphics.Imaging.BitmapPixelFormat,Windows.Graphics.Imaging,ContentType=WindowsRuntime]
    $null=[Windows.Graphics.Imaging.BitmapAlphaMode,Windows.Graphics.Imaging,ContentType=WindowsRuntime]
    $lang=[Windows.Globalization.Language]::new('en-US')
    $engine=[Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($lang)
    if($null -eq $engine){return 'blocked'}
    $writer=[Windows.Storage.Streams.DataWriter]::new();$pixelBytes=[OwnedManus]::Pixels($bitmap);$writer.WriteBytes($pixelBytes)
    $buffer=$writer.DetachBuffer()
    $software=[Windows.Graphics.Imaging.SoftwareBitmap]::CreateCopyFromBuffer($buffer,[Windows.Graphics.Imaging.BitmapPixelFormat]::Bgra8,$bitmap.Width,$bitmap.Height,[Windows.Graphics.Imaging.BitmapAlphaMode]::Ignore)
    $op=$engine.RecognizeAsync($software)
    $method=@([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {$_.Name -eq 'AsTask' -and $_.IsGenericMethod -and $_.GetGenericArguments().Count -eq 1 -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq ('IAsyncOperation'+[char]96+'1')})
    if($method.Count -ne 1){return 'blocked'}
    $task=$method[0].MakeGenericMethod([Windows.Media.Ocr.OcrResult]).Invoke($null,@($op))
    if(-not $task.Wait(5000)){try{$op.Cancel()}catch{};return 'blocked'}
    $text=($task.Result.Text.ToLowerInvariant() -replace '[^a-z0-9]','')
    if($text.Contains('fixturedecoy') -or $text.Contains('decoycovermarker')) { return 'wrong' }
    if($text.Contains('fixturetarget') -and $text.Contains(('targetcount'+$count))) { return 'exact' }
    return 'blocked'
  } catch { return 'blocked' }
  finally {
    if($null -ne $software){$software.Dispose()}
    if($null -ne $writer){$writer.Dispose()}
    if($null -ne $pixelBytes){[Array]::Clear($pixelBytes,0,$pixelBytes.Length)}
    if($null -ne $bitmap){$bitmap.Dispose()}
  }
}
function Mark-Visual($image,[int]$count) {
  $observed=Observe-Canvas $image $count
  if($observed -eq 'wrong'){ $script:proof.visual='wrong';throw 'wrong displayed content' }
  if($observed -ne 'exact'){ $script:proof.visual='blocked' }
  elseif($script:proof.visual -eq 'not_run'){ $script:proof.visual='exact' }
}
$spawnUnverified=$false
$oldTarget=[IntPtr]::Zero; $oldDecoy=[IntPtr]::Zero
$targetH=[IntPtr]::Zero; $decoyH=[IntPtr]::Zero
try {
  Require ($env:GITHUB_ACTIONS -ceq 'true' -and $env:RUNNER_ENVIRONMENT -ceq 'github-hosted' -and $env:RUNNER_OS -ceq 'Windows')
  $privateFull=[IO.Path]::GetFullPath($PrivateRoot)
  $runnerFull=[IO.Path]::GetFullPath($env:RUNNER_TEMP).TrimEnd('\')+'\'
  Require ($privateFull.StartsWith($runnerFull,[StringComparison]::OrdinalIgnoreCase) -and (Test-Path -LiteralPath $privateFull -PathType Container))
  Require (-not ((Get-Item -LiteralPath $privateFull).Attributes -band [IO.FileAttributes]::ReparsePoint))
  Require ($FixtureHash -cmatch '^[A-F0-9]{64}$' -and [IO.Path]::GetFullPath($FixturePath).StartsWith($privateFull.TrimEnd('\')+'\',[StringComparison]::OrdinalIgnoreCase) -and (Test-Path -LiteralPath $FixturePath -PathType Leaf))
  Require ((Get-FileHash -LiteralPath $FixturePath -Algorithm SHA256).Hash -ceq $FixtureHash)
  foreach($assembly in @('UIAutomationClient','UIAutomationTypes','WindowsBase','System.Drawing')){Add-Type -AssemblyName $assembly}
  Add-Type -TypeDefinition $native -Language CSharp -ReferencedAssemblies @('System.dll','System.Core.dll','System.Drawing.dll')
  $buttonType=[Windows.Automation.ControlType]::Button
  $imageType=[Windows.Automation.ControlType]::Image
  $hostType=[OwnedManus]::Host()
  if($hostType -eq 0){$proof.host='unsupported_or_noninteractive';throw 'host blocked'}
  $proof.host=if($hostType -eq 1){'workstation_26100_or_newer'}else{'server_26100_or_newer'}
  $stage='install'
  $runtime=Join-Path ([Environment]::GetEnvironmentVariable('ProgramFiles(x86)')) 'Microsoft/EdgeWebView/Application'
  Require (@(Get-ChildItem -Path "$runtime/*/msedgewebview2.exe" -File -ErrorAction SilentlyContinue).Count -ge 1)
  $packs=@(Get-ChildItem -File 'src-tauri/target/release/bundle/nsis/*.exe')
  Require ($packs.Count -eq 1)
  $standalone=(Resolve-Path -LiteralPath 'src-tauri/target/release/manus-tauri.exe').Path
  $expected=Nsis-PayloadHash $standalone
  $install=Join-Path $privateFull 'app'
  $env:APPDATA=Join-Path $privateFull 'roaming'
  $env:LOCALAPPDATA=Join-Path $privateFull 'local'
  $env:WEBVIEW2_USER_DATA_FOLDER=Join-Path $privateFull 'webview'
  @($env:APPDATA,$env:LOCALAPPDATA,$env:WEBVIEW2_USER_DATA_FOLDER)|ForEach-Object {[void][IO.Directory]::CreateDirectory($_)}
  $profileRoot=Get-Item -LiteralPath $env:WEBVIEW2_USER_DATA_FOLDER
  Require ($profileRoot.PSIsContainer -and -not ($profileRoot.Attributes -band [IO.FileAttributes]::ReparsePoint) -and @(Get-ChildItem -LiteralPath $profileRoot.FullName -Force).Count -eq 0)
  $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS='--force-renderer-accessibility --disable-background-networking --proxy-server=127.0.0.1:9 --proxy-bypass-list=localhost;127.0.0.1;[::1];tauri.localhost'
  $spawnUnverified=$true
  $installer=Start-Owned $packs[0].FullName (('/S /NS /D=')+$install) $false $InstallerHash
  $spawnUnverified=$false
  Require ($installer.WaitExit(90000) -and $installer.ExitCode() -eq 0)
  [void](Wait-Value {$installer.EndedStreams()} 5);Require (-not $installer.Bad)
  $exe=Join-Path $install 'manus-tauri.exe'
  Require ((Test-Path -LiteralPath $exe -PathType Leaf) -and (Get-FileHash -LiteralPath $exe -Algorithm SHA256).Hash -ceq $expected)
  $proof.install='exact_nsis_payload'
  $stage='startup'
  # Re-observe the exact profile empty after NSIS, immediately before the app launch.
  $profileRoot=Get-Item -LiteralPath $env:WEBVIEW2_USER_DATA_FOLDER
  Require ($profileRoot.PSIsContainer -and -not ($profileRoot.Attributes -band [IO.FileAttributes]::ReparsePoint) -and @(Get-ChildItem -LiteralPath $profileRoot.FullName -Force).Count -eq 0)
  $spawnUnverified=$true
  $app=Start-Owned $exe '' $false $expected
  $spawnUnverified=$false
  $appH=Wait-Value {if(-not $app.Live()){throw 'app exited'};$h=$app.Main();if($h -ne [IntPtr]::Zero -and [OwnedManus]::Visible($h,$app)){$h}} 45
  [void](App-Root)
  $stage='profile'
  # Fixed new private WebView profile metadata only; no contents or general OS known-folder claim.
  $eb=Join-Path $profileRoot.FullName 'EBWebView';$defaultProfile=Join-Path $eb 'Default'
  [void](Wait-Value {
    if((Test-Path -LiteralPath $eb -PathType Container) -and (Test-Path -LiteralPath $defaultProfile -PathType Container)){
      $dirs=@((Get-Item -LiteralPath $profileRoot.FullName),(Get-Item -LiteralPath $eb),(Get-Item -LiteralPath $defaultProfile))
      if(@($dirs|Where-Object {-not $_.PSIsContainer -or ($_.Attributes -band [IO.FileAttributes]::ReparsePoint)}).Count -eq 0){$true}
    }
  } 12)
  $proof.profile='fresh_private_webview_profile'
  $stage='sterile_before_ui'
  Check-Catalog
  $stage='startup_skip_setup'
  Press-App 'Skip Setup'
  $stage='startup_after_skip'
  Wait-App
  $stage='startup_window_preview'
  Press-App 'Window preview'
  $stage='fixture'
  Start-Fixture
  $stage='passive'
  $image=Take-Still $false 0
  Require ($null -eq (Exact-Element (App-Root) $controlName $buttonType $true))
  Quiet-Counts 0
  Press-App 'Discard snapshot'
  Require ($null -eq (Exact-Element (App-Root) 'Local snapshot of the chosen window' $imageType $true))
  $proof.passive='pass'
  $stage='empty'
  $image=Take-Still $true 0
  Mark-Visual $image 0
  $m=Open-Review
  $confirm=Native-Button $m 1 'Invoke once'
  if($confirm.Current.IsEnabled){
    Press-Native $m 1 'Invoke once'
    if([OwnedManus]::GetForegroundWindow() -eq $m -and [OwnedManus]::Own($m,$app)){
      Require ([OwnedManus]::Selection($m,$app) -eq -1)
      Quiet-Counts 0
      Press-Native $m 2 'Cancel'
      [void](Control-Receipt @($receiptCancelled,$receiptRefused))
      $proof.empty='refused_still_open'
    }else{
      [void](Control-Receipt @($receiptCancelled,$receiptRefused))
      $proof.empty='refused_closed'
    }
  }else{
    Require ([OwnedManus]::Selection($m,$app) -eq -1)
    Press-Native $m 2 'Cancel'
    [void](Control-Receipt @($receiptCancelled))
    $proof.empty='disabled_then_cancelled'
  }
  Quiet-Counts 0
  $stage='cancel'
  $image=Take-Still $true 0
  Mark-Visual $image 0
  $m=Open-Review
  Press-Native $m 2 'Cancel'
  [void](Control-Receipt @($receiptCancelled))
  Quiet-Counts 0
  $proof.cancel='pass'
  $stage='selected_invoke'
  $image=Take-Still $true 0
  Mark-Visual $image 0
  $m=Open-Review
  Select-Row $m $reviewLabel 0
  Exact-Fixture; Counts 0
  Press-Native $m 1 'Invoke once'
  [void](Control-Receipt @($receiptReturned))
  [void](Wait-Value {
    if($fixture.Bad -or $fixture.Decoy -ne 0){throw 'unexpected effect'}
    ($fixture.Target -eq 1 -and [OwnedManus]::FixtureText($targetH,$fixture,4) -ceq 'target count: 1')
  } 5)
  Quiet-Counts 1
  $proof.invoke='returned_one_target_zero_decoy'
  $stage='stale_replacement'
  $image=Take-Still $true 1
  Mark-Visual $image 1
  $old=$fixture; $oldTarget=$targetH; $oldDecoy=$decoyH; $oldBirth=$old.Birth
  Require ($old.Stop() -and [OwnedManus]::Gone($oldTarget) -and [OwnedManus]::Gone($oldDecoy))
  [void](Wait-Value {$old.EndedStreams()} 3)
  Require ($old.Ready -eq 1 -and $old.Target -eq 1 -and $old.Decoy -eq 0 -and -not $old.Bad)
  $fixture=$null; $targetH=[IntPtr]::Zero; $decoyH=[IntPtr]::Zero
  Check-Catalog
  Start-Fixture
  Require ($fixture.Birth -ne $oldBirth -and $targetH -ne $oldTarget -and $decoyH -ne $oldDecoy)
  $stale=Exact-Element (App-Root) $controlName $buttonType $true
  if($null -eq $stale -or -not $stale.Current.IsEnabled){
    $proof.stale='control_unavailable'
  }else{
    Press-App $controlName
    $deadline=[Diagnostics.Stopwatch]::StartNew();$unexpected=[IntPtr]::Zero;$refused=$false
    do{
      $fg=[OwnedManus]::GetForegroundWindow()
      if($fg -ne $appH -and [OwnedManus]::Own($fg,$app) -and [OwnedManus]::GetWindow($fg,4) -eq $appH -and [OwnedManus]::Title($fg,$app) -ceq $reviewTitle){$unexpected=$fg;break}
      if($fg -eq $appH){
        $ref=Exact-Element (App-Root) $receiptRefused $null $true
        if($null -ne $ref -and -not $ref.Current.IsOffscreen){$refused=$true;break}
        $uncertain=Exact-Element (App-Root) $receiptUncertain $null $true
        if($null -ne $uncertain -and -not $uncertain.Current.IsOffscreen){$proof.stale='uncertain';throw 'stale uncertain'}
      }
      Start-Sleep -Milliseconds 100
    }while($deadline.Elapsed.TotalSeconds -lt 8)
    if($unexpected -ne [IntPtr]::Zero){Press-Native $unexpected 2 'Cancel';$proof.stale='unexpected_modal_cancelled';throw 'stale unexpectedly opened review'}
    Require $refused
    [void](Control-Receipt @($receiptRefused))
    $proof.stale='native_refused_without_modal'
  }
  Quiet-Counts 0
  $stage='complete'
  $proof.result=if($proof.visual -eq 'exact'){'pass'}else{'visual_blocked_after_semantic'}
} catch {
  if($proof.result -eq 'pass'){$proof.result='failed'}
} finally {
  $proof.stage=$stage
  $clean=(-not $spawnUnverified)
  foreach($p in @($fixture,$old,$app,$installer)) {
    if($null -ne $p){
      try { if(-not $p.Stop()){$clean=$false} }catch{$clean=$false}
    }
  }
  foreach($h in @($targetH,$decoyH,$oldTarget,$oldDecoy,$appH)) {
    if($h -ne [IntPtr]::Zero){try{if(-not [OwnedManus]::Gone($h)){$clean=$false}}catch{$clean=$false}}
  }
  foreach($p in @($fixture,$old,$app,$installer)){
    if($null -ne $p){try{[void](Wait-Value {$p.EndedStreams()} 3);if($p.Bad -or $p.Decoy -ne 0){$clean=$false}}catch{$clean=$false}}
  }
  foreach($p in @($fixture,$old,$app,$installer)){if($null -ne $p){try{$p.Dispose()}catch{$clean=$false}}}
  $proof.cleanup=if($clean){'known_originals_retired'}else{'unverified'}
  if(-not $clean){$proof.result='cleanup_unverified'}
  Write-Output ('MANUS-OWNED-PRODUCT-ACCEPTANCE '+($proof|ConvertTo-Json -Compress -Depth 4))
}
if($proof.result -ne 'pass'){exit 1}
