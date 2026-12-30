# Fixed owned-only installed product acceptance. NONMERGE diagnostic.
# No target input, global capture, UIA desktop root, model, credentials, raw log or artifact.
param([Parameter(Mandatory=$true)][string]$FixturePath,
      [Parameter(Mandatory=$true)][string]$FixtureHash,
      [Parameter(Mandatory=$true)][string]$InstallerHash,
      [Parameter(Mandatory=$true)][string]$PrivateRoot,
      [Parameter(Mandatory=$true)][string]$AlternateDesktopName,
      [Parameter(Mandatory=$true)][string]$DriverHash,
      [switch]$PrivateDesktopChild)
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

// One actual owned test desktop/driver. No product authority and no general launcher.
public static class OwnedDesktopNative {
 const uint ReadObjects=1, CreateWindow=2, Enumerate=0x40, WriteObjects=0x80, SwitchAccess=0x100, ReadControl=0x20000;
 const uint InheritFlag=1, DaclInfo=4, DesktopAll=0x000F01FF;
 const uint ExtStartup=0x00080000, UnicodeEnv=0x00000400, NoWindow=0x08000000, Suspended=4;
 const uint StartUseStd=0x100, AttrHandles=0x00020002, AttrJobs=0x0002000D;
 const uint KillOnJobClose=0x2000;
 [StructLayout(LayoutKind.Sequential)] struct SA { public int Length;public IntPtr Descriptor;[MarshalAs(UnmanagedType.Bool)]public bool Inherit; }
 [StructLayout(LayoutKind.Sequential,CharSet=CharSet.Unicode)] struct SI {
   public int cb; public string reserved,desktop,title;public uint x,y,xsize,ysize,xchars,ychars,fill,flags;
   public ushort show,reserved2;public IntPtr reservedBytes,stdin,stdout,stderr;
 }
 [StructLayout(LayoutKind.Sequential)] struct SIX { public SI Startup;public IntPtr Attributes; }
 [StructLayout(LayoutKind.Sequential)] internal struct PI { public IntPtr Process,Thread;public uint Pid,Tid; }
 [StructLayout(LayoutKind.Sequential)] struct BL {
   public long PerProcess,PerJob;public uint Flags;public UIntPtr Minimum,Maximum;public uint ActiveLimit;public UIntPtr Affinity;
   public uint Priority,Scheduling;
 }
 [StructLayout(LayoutKind.Sequential)] struct IO { public ulong ReadOps,WriteOps,OtherOps,ReadBytes,WriteBytes,OtherBytes; }
 [StructLayout(LayoutKind.Sequential)] struct EL { public BL Basic;public IO Counts;public UIntPtr ProcessLimit,JobLimit,PeakProcess,PeakJob; }
 [StructLayout(LayoutKind.Sequential)] struct BA { public long User,Kernel,PeriodUser,PeriodKernel;public uint Faults,Total,Active,Terminated; }
 delegate bool WindowCallback(IntPtr hwnd,IntPtr arg);
 [DllImport("user32.dll",SetLastError=true)] static extern IntPtr GetProcessWindowStation();
 [DllImport("user32.dll",SetLastError=true)] static extern IntPtr GetThreadDesktop(uint tid);
 [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
 [DllImport("user32.dll",SetLastError=true)] static extern IntPtr OpenInputDesktop(uint flags,bool inherit,uint access);
 [DllImport("user32.dll",SetLastError=true,CharSet=CharSet.Unicode,EntryPoint="OpenDesktopW")] static extern IntPtr OpenNamed(string name,uint flags,bool inherit,uint access);
 [DllImport("user32.dll",SetLastError=true,CharSet=CharSet.Unicode,EntryPoint="CreateDesktopW")] static extern IntPtr CreateDesk(string name,IntPtr device,IntPtr mode,uint flags,uint access,ref SA security);
 [DllImport("user32.dll",SetLastError=true)] static extern bool CloseDesktop(IntPtr desk);
 [DllImport("user32.dll",SetLastError=true)] static extern bool SwitchDesktop(IntPtr desk);
 [DllImport("user32.dll",SetLastError=true)] static extern bool SetThreadDesktop(IntPtr desk);
 [DllImport("user32.dll",SetLastError=true,CharSet=CharSet.Unicode,EntryPoint="GetUserObjectInformationW")] static extern bool ObjectInfo(IntPtr obj,int index,StringBuilder buffer,int size,out int needed);
 [DllImport("user32.dll",SetLastError=true,EntryPoint="GetUserObjectInformationW")] static extern bool ObjectIo(IntPtr obj,int index,out int value,int size,out int needed);
 [DllImport("user32.dll",SetLastError=true)] static extern bool GetUserObjectSecurity(IntPtr obj,ref uint requested,[Out] byte[] descriptor,uint length,out uint needed);
 [DllImport("user32.dll",SetLastError=true)] static extern bool EnumDesktopWindows(IntPtr desk,WindowCallback callback,IntPtr arg);
 [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr hwnd);
 [DllImport("wtsapi32.dll",SetLastError=true,CharSet=CharSet.Unicode,EntryPoint="WTSQuerySessionInformationW")] static extern bool WtsInfo(IntPtr server,int session,int kind,out IntPtr data,out int size);
 [DllImport("wtsapi32.dll")] static extern void WTSFreeMemory(IntPtr data);
 [DllImport("advapi32.dll",SetLastError=true,CharSet=CharSet.Unicode,EntryPoint="ConvertStringSecurityDescriptorToSecurityDescriptorW")] static extern bool SecurityFromString(string sddl,uint revision,out IntPtr descriptor,out uint size);
 [DllImport("kernel32.dll")] static extern IntPtr LocalFree(IntPtr p);
 [DllImport("kernel32.dll",SetLastError=true,CharSet=CharSet.Unicode,EntryPoint="CreateJobObjectW")] static extern IntPtr CreateJobObject(IntPtr security,string name);
 [DllImport("kernel32.dll",SetLastError=true)] static extern bool SetInformationJobObject(IntPtr job,int kind,ref EL info,uint size);
 [DllImport("kernel32.dll",SetLastError=true)] static extern bool QueryInformationJobObject(IntPtr job,int kind,out BA info,uint size,out uint actual);
 [DllImport("kernel32.dll",SetLastError=true,EntryPoint="QueryInformationJobObject")] static extern bool QueryJobLimits(IntPtr job,int kind,out EL info,uint size,out uint actual);
 [DllImport("kernel32.dll",SetLastError=true)] static extern bool IsProcessInJob(IntPtr process,IntPtr job,out bool member);
 [DllImport("kernel32.dll",SetLastError=true)] static extern bool TerminateJobObject(IntPtr job,uint code);
 [DllImport("kernel32.dll",SetLastError=true)] static extern bool CloseHandle(IntPtr handle);
 [DllImport("kernel32.dll",SetLastError=true)] static extern bool CreatePipe(out IntPtr read,out IntPtr write,ref SA security,uint size);
 [DllImport("kernel32.dll",SetLastError=true)] static extern bool SetHandleInformation(IntPtr handle,uint mask,uint flags);
 [DllImport("kernel32.dll",SetLastError=true)] static extern bool InitializeProcThreadAttributeList(IntPtr list,int count,uint flags,ref UIntPtr size);
 [DllImport("kernel32.dll",SetLastError=true)] static extern bool UpdateProcThreadAttribute(IntPtr list,uint flags,IntPtr attr,IntPtr value,UIntPtr size,IntPtr previous,IntPtr actual);
 [DllImport("kernel32.dll")] static extern void DeleteProcThreadAttributeList(IntPtr list);
 [DllImport("kernel32.dll",SetLastError=true,CharSet=CharSet.Unicode,EntryPoint="CreateProcessW")]
 static extern bool CreateProcess(string application,StringBuilder command,IntPtr procAttrs,IntPtr threadAttrs,bool inherit,uint flags,IntPtr environment,string cwd,ref SIX startup,out PI process);
 [DllImport("kernel32.dll",SetLastError=true)] static extern uint ResumeThread(IntPtr thread);
 [DllImport("kernel32.dll")] static extern uint GetProcessId(IntPtr process);
 [DllImport("kernel32.dll")] static extern uint GetThreadId(IntPtr thread);
 [DllImport("kernel32.dll")] static extern uint GetProcessIdOfThread(IntPtr thread);
 [DllImport("kernel32.dll")] static extern bool ProcessIdToSessionId(uint pid,out uint session);
 [DllImport("kernel32.dll")] static extern bool GetProcessTimes(IntPtr process,out long birth,out long exit,out long kernel,out long user);
 [DllImport("kernel32.dll")] static extern IntPtr GetCurrentProcess();
 [DllImport("advapi32.dll",SetLastError=true)] static extern bool OpenProcessToken(IntPtr process,uint access,out IntPtr token);
 [DllImport("advapi32.dll",SetLastError=true)] static extern bool GetTokenInformation(IntPtr token,int kind,IntPtr info,uint length,out uint needed);
 [DllImport("advapi32.dll")] static extern bool IsValidSid(IntPtr sid);
 [DllImport("advapi32.dll")] static extern uint GetLengthSid(IntPtr sid);
 [DllImport("kernel32.dll")] static extern uint WaitForSingleObject(IntPtr process,uint milliseconds);
 [DllImport("kernel32.dll")] static extern bool TerminateProcess(IntPtr process,uint code);
 [DllImport("kernel32.dll")] static extern bool GetExitCodeProcess(IntPtr process,out uint code);
 static void Need(bool b,string s) { if(!b)throw new InvalidOperationException(s); }
 public static bool Within(Stopwatch clock){return clock!=null&&clock.IsRunning&&clock.ElapsedMilliseconds<360000;}
 static bool Handle(IntPtr p){return p!=IntPtr.Zero&&p!=new IntPtr(-1);}
 public static bool FixedName(string name){return name!=null&&System.Text.RegularExpressions.Regex.IsMatch(name,@"\AManusOwnedAcceptance_[0-9a-f]{32}\z",System.Text.RegularExpressions.RegexOptions.CultureInvariant);}
 static string NameOf(IntPtr h){int n;StringBuilder b=new StringBuilder(128);return Handle(h)&&ObjectInfo(h,2,b,b.Capacity*2,out n)&&n>0&&n<=b.Capacity*2?b.ToString():"";}
 static bool Connected(){
   if(!Environment.UserInteractive)return false;
   int id;using(Process self=Process.GetCurrentProcess()){id=self.SessionId;}
   if(id<=0||NameOf(GetProcessWindowStation())!="WinSta0")return false;
   IntPtr p=IntPtr.Zero;int n;try{return WtsInfo(IntPtr.Zero,id,8,out p,out n)&&Handle(p)&&n==4&&Marshal.ReadInt32(p)==0;}finally{if(Handle(p))WTSFreeMemory(p);}
 }
 static bool IsInputHandle(IntPtr d){
   int value,needed;return Handle(d)&&ObjectIo(d,6,out value,4,out needed)&&needed==4&&value==1;
 }
 public static bool MatchesPrivateInputHandle(IntPtr d,string name){
   return FixedName(name)&&NameOf(d)==name&&IsInputHandle(d)&&NameOf(d)==name;
 }
 static string Input(){
   IntPtr d=OpenInputDesktop(0,false,ReadObjects);if(!Handle(d))return "";
   try{return IsInputHandle(d)?NameOf(d):"";}finally{Need(CloseDesktop(d),"desktop input close");}
 }
 public static bool Current(string name){return FixedName(name)&&Connected()&&NameOf(GetThreadDesktop(GetCurrentThreadId()))==name&&Input()==name;}
 // Borrowed per-thread HDESK is never closed. Caller has already proved exact owned PID/TID.
 public static bool ThreadOn(uint tid,string name){return tid!=0&&FixedName(name)&&NameOf(GetThreadDesktop(tid))==name;}
 enum Visibility { Empty, Visible, Bound, EnumFalse, Exception }
 static Visibility ObserveVisibility(IntPtr desk) {
   int count=0;Visibility stopped=Visibility.Empty;
   WindowCallback cb=delegate(IntPtr h,IntPtr u){
     if(stopped!=Visibility.Empty)return false;
     try{
       if(++count>512){stopped=Visibility.Bound;return false;}
       if(IsWindowVisible(h)){stopped=Visibility.Visible;return false;}
       return true;
     }catch{stopped=Visibility.Exception;return false;}
   };
   try{
     bool r=EnumDesktopWindows(desk,cb,IntPtr.Zero);
     // No false enumeration is evidence of an empty desktop, even with zero callbacks.
     return stopped!=Visibility.Empty?stopped:(r?Visibility.Empty:Visibility.EnumFalse);
   }catch{return stopped!=Visibility.Empty?stopped:Visibility.Exception;}
   finally{GC.KeepAlive(cb);}
 }
 static bool NoVisible(IntPtr desk){return ObserveVisibility(desk)==Visibility.Empty;}
 static string VisibilityFailure(string region,Visibility observed){
   // Only fixed caller regions and closed enum suffixes; no HWND, raw errors or metadata.
   switch(observed){
     case Visibility.Visible:return region+"_visible";
     case Visibility.Bound:return region+"_bound";
     case Visibility.EnumFalse:return region+"_enum_false";
     case Visibility.Exception:return region+"_exception";
     default:return region;
   }
 }
 sealed class TokenFacts {
   public readonly string User,Integrity;public readonly bool Elevated;
   public TokenFacts(string u,string i,bool e){User=u;Integrity=i;Elevated=e;}
   public bool Same(TokenFacts other){return other!=null&&User==other.User&&Integrity==other.Integrity&&Elevated==other.Elevated;}
 }
 static string TokenSid(IntPtr token,int what){
   uint n=0;bool first=GetTokenInformation(token,what,IntPtr.Zero,0,out n);
   Need(!first&&Marshal.GetLastWin32Error()==122&&n>=(uint)(IntPtr.Size+4)&&n<=4096,"token SID size");
   IntPtr block=Marshal.AllocHGlobal((int)n);
   try{
     uint actual;Need(GetTokenInformation(token,what,block,n,out actual)&&actual>=(uint)(IntPtr.Size+4)&&actual<=n,"token SID");
     IntPtr ptr=Marshal.ReadIntPtr(block);
     long start=block.ToInt64(),end=checked(start+actual),where=ptr.ToInt64();
     Need(where>=start&&where<=end-8,"token SID bounds");
     // SID minimum 8 bytes; bound the subauthority count before IsValidSid.
     int subs=Marshal.ReadByte(ptr,1);Need(subs<=15&&where<=end-(8+4*subs),"token SID extent");
     Need(IsValidSid(ptr)&&GetLengthSid(ptr)==(uint)(8+4*subs),"token SID valid");
     return new System.Security.Principal.SecurityIdentifier(ptr).Value;
   }finally{Marshal.FreeHGlobal(block);}
 }
 static TokenFacts TokenOf(IntPtr process){
   IntPtr token;Need(OpenProcessToken(process,8,out token)&&Handle(token),"token query");
   try{
     string user=TokenSid(token,1),integrity=TokenSid(token,25);
     Need(user!="S-1-5-18"&&user.Length>12&&integrity.StartsWith("S-1-16-",StringComparison.Ordinal),"token identity");
     IntPtr bit=Marshal.AllocHGlobal(4);
     try{
       uint n;Need(GetTokenInformation(token,20,bit,4,out n)&&n==4,"token elevation");
       int value=Marshal.ReadInt32(bit);Need(value==0||value==1,"token elevation value");
       return new TokenFacts(user,integrity,value==1);
     }finally{Marshal.FreeHGlobal(bit);}
   }finally{Need(CloseHandle(token),"token close");}
 }
 public static string TokenLabel(){return TokenOf(GetCurrentProcess()).Elevated?"inherited_elevated":"inherited_standard";}
 static string UserSid(){using(var identity=System.Security.Principal.WindowsIdentity.GetCurrent()){return identity.User==null?"":identity.User.Value;}}
 static bool ExactDacl(IntPtr desk,string sid){
   uint want=DaclInfo,n;bool initial=GetUserObjectSecurity(desk,ref want,null,0,out n);
   if(initial||Marshal.GetLastWin32Error()!=122||n==0||n>4096)return false;
   byte[] bytes=new byte[n];uint actual;
   if(!GetUserObjectSecurity(desk,ref want,bytes,n,out actual)||actual==0||actual>n)return false;
   var sd=new System.Security.AccessControl.RawSecurityDescriptor(bytes,0);
   var flags=System.Security.AccessControl.ControlFlags.DiscretionaryAclPresent|System.Security.AccessControl.ControlFlags.DiscretionaryAclProtected;
   if((sd.ControlFlags&flags)!=flags||sd.DiscretionaryAcl==null||sd.DiscretionaryAcl.Count!=2)return false;
   bool user=false,system=false;
   foreach(System.Security.AccessControl.GenericAce x in sd.DiscretionaryAcl){
     var a=x as System.Security.AccessControl.CommonAce;
     if(a==null||a.AceQualifier!=System.Security.AccessControl.AceQualifier.AccessAllowed||
       a.AceFlags!=System.Security.AccessControl.AceFlags.None||a.AccessMask!=(int)DesktopAll)return false;
     string s=a.SecurityIdentifier.Value;
     if(s==sid&&!user)user=true;else if(s=="S-1-5-18"&&!system)system=true;else return false;
   }return user&&system;
 }
 public sealed class Scope {
   public readonly string DeskName;
   IntPtr original,owned,job;Thread creator;bool created,closed;string ownerSid;
   // Fixed local regions only. The creator never writes the controller's
   // published step; a timeout cannot be reclassified by a late worker.
   string preparation="not_run",cleanupStep="not_run";
   public string PreparationStep {get{return preparation;}}
   public string CleanupStep {get{return cleanupStep;}}
   public Scope(string name){Need(FixedName(name),"desktop name");DeskName=name;}
   public IntPtr Job {get{Need(Handle(job)&&created,"desktop job");return job;}}
   public void Prepare(Stopwatch clock){
     preparation="original_active";
     Need(Within(clock)&&Connected()&&NameOf(GetThreadDesktop(GetCurrentThreadId()))=="Default"&&Input()=="Default","original desktop");
     preparation="original_handle";
     original=OpenInputDesktop(0,false,ReadObjects|SwitchAccess);Need(Handle(original)&&NameOf(original)=="Default","retained original");
     preparation="user_identity";
     string sid=UserSid();ownerSid=sid;Need(TokenOf(GetCurrentProcess()).User==sid&&sid.Length>12&&sid!="S-1-5-18"&&System.Text.RegularExpressions.Regex.IsMatch(sid,@"\AS-1-[0-9-]+\z"),"private desktop user");
     Exception fault=null;string faultStep=null;
     preparation="creator_start";
     creator=new Thread(delegate(){
       IntPtr descriptor=IntPtr.Zero;string step="creator_deadline";
       try{
         Need(Within(clock),"desktop deadline");
         step="desktop_absent";
         IntPtr exists=OpenNamed(DeskName,0,false,ReadObjects);
         if(Handle(exists)){Need(CloseDesktop(exists),"existing desktop close");throw new InvalidOperationException("desktop already exists");}
         Need(Marshal.GetLastWin32Error()==2,"desktop absence");
         step="descriptor_build";
         uint size;
         string sddl="D:P(A;;0x000F01FF;;;SY)(A;;0x000F01FF;;;"+sid+")";
         Need(SecurityFromString(sddl,1,out descriptor,out size)&&Handle(descriptor)&&size>0&&size<=4096,"desktop DACL");
         SA sa=new SA();sa.Length=Marshal.SizeOf(typeof(SA));sa.Descriptor=descriptor;sa.Inherit=false;
         step="desktop_create";
         Need(Within(clock),"desktop create deadline");
         owned=CreateDesk(DeskName,IntPtr.Zero,IntPtr.Zero,0,ReadObjects|CreateWindow|Enumerate|WriteObjects|SwitchAccess|ReadControl,ref sa);
         step="desktop_identity";
         Need(Within(clock)&&Handle(owned)&&NameOf(owned)==DeskName,"private desktop identity");
         step="desktop_acl";
         Need(ExactDacl(owned,sid),"private desktop ACL");
         // Only this fresh creator thread, never input desktop switching.
         // CreateDesktop is documented to assign its thread; if the actual
         // borrowed desktop is still exact Default, explicitly bind the
         // exact retained same-named verified-DACL desktop once. Unknown
         // associations fail closed, and the borrowed readback is mandatory.
         step="desktop_creator_current";
         string current=NameOf(GetThreadDesktop(GetCurrentThreadId()));
         if(current=="Default"){
           step="desktop_creator_associate";
           Need(Within(clock)&&NameOf(owned)==DeskName&&Within(clock),"creator association preflight");
           Need(SetThreadDesktop(owned)&&Within(clock),"creator association");
         }else Need(current==DeskName,"creator current desktop");
         step="desktop_creator_recheck";
         Need(Within(clock)&&NameOf(owned)==DeskName&&NameOf(GetThreadDesktop(GetCurrentThreadId()))==DeskName&&Within(clock),"creator desktop recheck");
         step="desktop_empty";
         Visibility visible=ObserveVisibility(owned);
         if(visible!=Visibility.Empty)step=VisibilityFailure(step,visible);
         Need(visible==Visibility.Empty,"private desktop visibility");
         created=true;
       }catch(Exception e){fault=e;faultStep=step;}
       finally{
         if(Handle(descriptor)&&LocalFree(descriptor)!=IntPtr.Zero&&fault==null){fault=new InvalidOperationException("desktop DACL free");faultStep="descriptor_release";}
       }
     });
     creator.IsBackground=true;creator.Start();
     preparation="creator_join";
     Need(creator.Join(5000),"desktop creator timeout");
     preparation=fault!=null?faultStep:"creator_result";
     Need(Within(clock)&&fault==null&&created&&Handle(owned),"desktop prepare");
     preparation="desktop_acl_recheck";
     Need(ExactDacl(owned,sid),"desktop ACL recheck");
     preparation="desktop_empty_recheck";
     Visibility visibleAgain=ObserveVisibility(owned);
     if(visibleAgain!=Visibility.Empty)preparation=VisibilityFailure(preparation,visibleAgain);
     Need(visibleAgain==Visibility.Empty,"desktop visibility recheck");
     preparation="original_recheck";
     Need(Input()=="Default"&&Within(clock),"desktop prepare");
     preparation="job_create";
     job=CreateJobObject(IntPtr.Zero,null);Need(Handle(job),"owned job");
     EL limits=new EL();limits.Basic.Flags=KillOnJobClose;
     preparation="job_limit";
     Need(SetInformationJobObject(job,9,ref limits,(uint)Marshal.SizeOf(typeof(EL)))&&JobLimits(),"job limit");
     preparation="job_count";
     Need(JobCount()==0&&Within(clock),"initial job");
     preparation="complete";
   }
   public bool Contains(Spawned child){bool member;return child!=null&&child.Identity()&&IsProcessInJob(child.Handle,Job,out member)&&member&&child.Identity();}
   public bool ReadyToSwitch(Spawned child){
     return created&&Handle(original)&&NameOf(original)=="Default"&&NameOf(owned)==DeskName&&ownerSid!=null&&
       ExactDacl(owned,ownerSid)&&JobLimits()&&Contains(child)&&child.Live()&&JobCount()==1&&NoVisible(owned)&&Connected()&&Input()=="Default";
   }
   public void Activate(Spawned child,Stopwatch clock){
     Need(Within(clock)&&ReadyToSwitch(child)&&Within(clock),"desktop activate");
     Need(SwitchDesktop(owned)&&Connected()&&Input()==DeskName&&Within(clock),"private input");
   }
   public bool Restore(){
     if(!Handle(original)||NameOf(original)!="Default"||!Connected())return false;
     string input=Input();
     if(input=="Default")return true;
     if(!created||!Handle(owned)||NameOf(owned)!=DeskName||input!=DeskName)return false;
     return SwitchDesktop(original)&&Connected()&&Input()=="Default"&&NameOf(original)=="Default";
   }
   public bool JobLimits(){
     EL limits=new EL();uint size=0;
     return Handle(job)&&QueryJobLimits(job,9,out limits,(uint)Marshal.SizeOf(typeof(EL)),out size)&&
       size==(uint)Marshal.SizeOf(typeof(EL))&&limits.Basic.Flags==KillOnJobClose;
   }
   public uint JobCount(){
     BA a=new BA();uint size=0;Need(Handle(job)&&QueryInformationJobObject(job,1,out a,(uint)Marshal.SizeOf(typeof(BA)),out size)&&size==(uint)Marshal.SizeOf(typeof(BA)),"job query");return a.Active;
   }
   public bool StopJob(){
     if(!Handle(job))return true;
     try{
       if(JobCount()!=0&&!TerminateJobObject(job,1))return false;
       var clock=Stopwatch.StartNew();
       while(clock.ElapsedMilliseconds<5000){if(JobCount()==0)return true;Thread.Sleep(40);}
       return false;
     }catch{return false;}
   }
   void CleanupFailure(string step){if(cleanupStep=="not_run")cleanupStep=step;}
   public bool CloseChecked(bool zero,bool restored){
     if(closed){CleanupFailure("close_unverified");return false;}closed=true;bool ok=zero&&restored;
     if(Handle(job)){
       try{if(!CloseHandle(job)){ok=false;CleanupFailure("job_close");}}
       catch{ok=false;CleanupFailure("job_close");}
       job=IntPtr.Zero;
     }
     if(Handle(owned)){
       // Only the retained CreateDesktop handle, exact same name, after
       // known creator retirement, owned job zero and original restoration.
       // Never close a borrowed thread desktop or act on another window.
       bool allowed=false;
       try{allowed=restored&&zero&&creator!=null&&!creator.IsAlive&&NameOf(owned)==DeskName;}
       catch{ok=false;CleanupFailure("owned_custody");}
       if(!allowed){ok=false;CleanupFailure("owned_custody");}
       else{
         // A passive empty-desktop refusal remains sticky. Releasing our
         // exact retained handle does not prove that passive check passed.
         Visibility observed=Visibility.Exception;
         try{observed=ObserveVisibility(owned);}catch{}
         if(observed!=Visibility.Empty){ok=false;CleanupFailure(VisibilityFailure("owned_empty",observed));}
         bool released=false;
         try{released=CloseDesktop(owned);}catch{}
         if(released)owned=IntPtr.Zero;
         else{ok=false;CleanupFailure("owned_close");}
       }
     } else if(creator!=null&&creator.IsAlive){ok=false;CleanupFailure("creator_alive");}
     if(Handle(original)){
       try{if(!CloseDesktop(original)){ok=false;CleanupFailure("original_close");}else original=IntPtr.Zero;}
       catch{ok=false;CleanupFailure("original_close");}
     }
     if(cleanupStep=="not_run")cleanupStep=ok?"complete":"close_unverified";
     return ok;
   }
 }
 public static string Quote(string a){
   Need(a!=null&&a.IndexOf('\0')<0,"argument");
   StringBuilder b=new StringBuilder();b.Append('"');int slashes=0;
   foreach(char c in a){
     if(c=='\\'){slashes++;continue;}
     if(c=='"'){b.Append('\\',slashes*2+1);b.Append(c);slashes=0;continue;}
     b.Append('\\',slashes);slashes=0;b.Append(c);
   }b.Append('\\',slashes*2);b.Append('"');return b.ToString();
 }
 static IntPtr EnvBlock(ProcessStartInfo si){
   var keys=new List<string>();
   foreach(string key in si.EnvironmentVariables.Keys){
     Need(key!=null&&key.Length>0&&key.IndexOf('=')<0&&key.IndexOf('\0')<0,"environment key");
     keys.Add(key);
   }
   keys.Sort(StringComparer.OrdinalIgnoreCase);StringBuilder block=new StringBuilder();string last=null;
   foreach(string key in keys){string value=si.EnvironmentVariables[key];Need(value!=null&&value.IndexOf('\0')<0&&!String.Equals(last,key,StringComparison.OrdinalIgnoreCase),"environment");
     block.Append(key).Append('=').Append(value).Append('\0');last=key;}
   block.Append('\0');Need(block.Length>1&&block.Length<=32767,"environment bound");return Marshal.StringToHGlobalUni(block.ToString());
 }
 static void CloseRaw(ref IntPtr h){if(Handle(h)){IntPtr v=h;h=IntPtr.Zero;Need(CloseHandle(v),"handle close");}}
 static bool CloseAll(ref IntPtr a,ref IntPtr b,ref IntPtr c,ref IntPtr d,ref IntPtr e,ref IntPtr f){
   bool ok=true;try{CloseRaw(ref a);}catch{ok=false;}try{CloseRaw(ref b);}catch{ok=false;}
   try{CloseRaw(ref c);}catch{ok=false;}try{CloseRaw(ref d);}catch{ok=false;}try{CloseRaw(ref e);}catch{ok=false;}try{CloseRaw(ref f);}catch{ok=false;}return ok;
 }
 static void Pipe(out IntPtr r,out IntPtr w,bool parentReads){
   SA a=new SA();a.Length=Marshal.SizeOf(typeof(SA));a.Inherit=true;
   Need(CreatePipe(out r,out w,ref a,0)&&Handle(r)&&Handle(w),"pipe");
   Need(SetHandleInformation(parentReads?r:w,InheritFlag,0),"pipe inheritance");
 }
 public sealed class Spawned : IDisposable {
   IntPtr process,thread;readonly uint session;public readonly uint Id,Tid;public readonly long Birth;
   public readonly System.IO.FileStream Output,Error;
   bool resumed,disposed;
   public IntPtr Handle{get{return process;}}
   internal Spawned(PI p,Microsoft.Win32.SafeHandles.SafeFileHandle rOut,Microsoft.Win32.SafeHandles.SafeFileHandle rErr,bool suspended){
     process=p.Process;thread=p.Thread;Id=p.Pid;Tid=p.Tid;long b=0,x=0,y=0,z=0;
     Need(OwnedDesktopNative.Handle(process)&&OwnedDesktopNative.Handle(thread)&&GetProcessId(process)==Id&&GetThreadId(thread)==Tid&&GetProcessIdOfThread(thread)==Id&&GetProcessTimes(process,out b,out x,out y,out z)&&b>0,"spawn identity");Birth=b;
     uint sid=0;int current;using(Process self=Process.GetCurrentProcess()){current=self.SessionId;}
     Need(current>0&&ProcessIdToSessionId(Id,out sid)&&sid==(uint)current&&GetProcessId(process)==Id,"spawn session");session=sid;
     // Read-only inherited current user/integrity/elevation proof; no token mutation.
     Need(TokenOf(GetCurrentProcess()).Same(TokenOf(process))&&Identity(),"spawn inherited token");
     Output=new System.IO.FileStream(rOut,System.IO.FileAccess.Read);
     Error=new System.IO.FileStream(rErr,System.IO.FileAccess.Read);
     resumed=!suspended;
   }
   public bool Identity(){long b,x,y,z;uint sid;return OwnedDesktopNative.Handle(process)&&GetProcessId(process)==Id&&GetProcessTimes(process,out b,out x,out y,out z)&&b==Birth&&ProcessIdToSessionId(Id,out sid)&&sid==session&&GetProcessId(process)==Id;}
   public bool Live(){return Identity()&&WaitForSingleObject(process,0)==258;}
   public bool Exited(){return Identity()&&WaitForSingleObject(process,0)==0;}
   public bool WaitExit(uint ms){return Identity()&&WaitForSingleObject(process,ms)==0&&Identity();}
   public int ExitCode(){uint code=0;Need(Exited()&&GetExitCodeProcess(process,out code)&&Exited(),"exit code");return unchecked((int)code);}
   public void Resume(Stopwatch clock){Need(Within(clock)&&!resumed&&Live()&&GetThreadId(thread)==Tid&&GetProcessIdOfThread(thread)==Id&&Within(clock),"resume identity");resumed=true;Need(ResumeThread(thread)==1&&Within(clock),"resume once");}
   public bool Stop(){return Identity()&&(!Live()||TerminateProcess(process,1))&&WaitExit(5000);}
   public void Dispose(){if(disposed)return;disposed=true;try{if(Output!=null)Output.Dispose();}finally{try{if(Error!=null)Error.Dispose();}finally{try{CloseRaw(ref thread);}finally{CloseRaw(ref process);}}}}
 }
 public static Spawned Launch(ProcessStartInfo si,string desk,IntPtr job,bool suspend,Stopwatch clock){
   Need((!suspend||Within(clock))&&FixedName(desk)&&si!=null&&si.RedirectStandardOutput&&si.RedirectStandardError&&!si.UseShellExecute&&si.CreateNoWindow&&suspend==Handle(job),"fixed launch");
   Need(System.IO.Path.IsPathRooted(si.FileName)&&System.IO.Path.IsPathRooted(si.WorkingDirectory),"launch paths");
   IntPtr inR=IntPtr.Zero,inW=IntPtr.Zero,outR=IntPtr.Zero,outW=IntPtr.Zero,errR=IntPtr.Zero,errW=IntPtr.Zero;
   IntPtr env=IntPtr.Zero,list=IntPtr.Zero,handles=IntPtr.Zero,jobs=IntPtr.Zero;bool listReady=false;PI p=new PI();bool spawned=false,transferred=false;
   try{
     Pipe(out inR,out inW,false);CloseRaw(ref inW);Pipe(out outR,out outW,true);Pipe(out errR,out errW,true);
     int count=suspend?2:1;UIntPtr bytes=UIntPtr.Zero;
     Need(!InitializeProcThreadAttributeList(IntPtr.Zero,count,0,ref bytes)&&Marshal.GetLastWin32Error()==122&&bytes.ToUInt64()>0&&bytes.ToUInt64()<=65536,"attribute size");
     list=Marshal.AllocHGlobal((int)bytes.ToUInt64());Need(InitializeProcThreadAttributeList(list,count,0,ref bytes),"attributes");listReady=true;
     handles=Marshal.AllocHGlobal(IntPtr.Size*3);Marshal.WriteIntPtr(handles,0,inR);Marshal.WriteIntPtr(handles,IntPtr.Size,outW);Marshal.WriteIntPtr(handles,IntPtr.Size*2,errW);
     Need(UpdateProcThreadAttribute(list,0,new IntPtr(AttrHandles),handles,new UIntPtr((uint)(IntPtr.Size*3)),IntPtr.Zero,IntPtr.Zero),"stdio whitelist");
     if(suspend){jobs=Marshal.AllocHGlobal(IntPtr.Size);Marshal.WriteIntPtr(jobs,job);Need(UpdateProcThreadAttribute(list,0,new IntPtr(AttrJobs),jobs,new UIntPtr((uint)IntPtr.Size),IntPtr.Zero,IntPtr.Zero),"job assignment");}
     env=EnvBlock(si);SIX startup=new SIX();startup.Startup.cb=Marshal.SizeOf(typeof(SIX));startup.Startup.desktop="WinSta0\\"+desk;startup.Startup.flags=StartUseStd;
     startup.Startup.stdin=inR;startup.Startup.stdout=outW;startup.Startup.stderr=errW;startup.Attributes=list;
     StringBuilder command=new StringBuilder(Quote(si.FileName)+(String.IsNullOrEmpty(si.Arguments)?"":" "+si.Arguments));
     Need(command.Length<32767,"command bound");
     Need(!suspend||Within(clock),"spawn deadline");
     bool made=CreateProcess(si.FileName,command,IntPtr.Zero,IntPtr.Zero,true,ExtStartup|UnicodeEnv|NoWindow|(suspend?Suspended:0),env,si.WorkingDirectory,ref startup,out p);
     Need(made,"explicit desktop spawn");spawned=true;
     Need(!suspend||Within(clock),"spawn elapsed");
     CloseRaw(ref inR);CloseRaw(ref outW);CloseRaw(ref errW);
     var outSafe=new Microsoft.Win32.SafeHandles.SafeFileHandle(outR,true);outR=IntPtr.Zero;
     var errSafe=new Microsoft.Win32.SafeHandles.SafeFileHandle(errR,true);errR=IntPtr.Zero;
     try{Spawned child=new Spawned(p,outSafe,errSafe,suspend);transferred=true;return child;}
     catch{outSafe.Dispose();errSafe.Dispose();throw;}
   }finally{
     if(listReady)DeleteProcThreadAttributeList(list);
     if(Handle(list))Marshal.FreeHGlobal(list);if(Handle(handles))Marshal.FreeHGlobal(handles);if(Handle(jobs))Marshal.FreeHGlobal(jobs);if(Handle(env))Marshal.FreeHGlobal(env);
     bool handlesClosed=CloseAll(ref inR,ref inW,ref outW,ref errW,ref outR,ref errR);
     if(spawned&&!transferred){
       // Only the actual returned original process handle, never reopen PID.
       // Outer job containment is already present for its suspended driver/descendants.
       if(Handle(p.Process)&&GetProcessId(p.Process)==p.Pid&&WaitForSingleObject(p.Process,0)==258){TerminateProcess(p.Process,1);WaitForSingleObject(p.Process,5000);}
       if(Handle(p.Thread)&&!CloseHandle(p.Thread))handlesClosed=false;
       if(Handle(p.Process)&&!CloseHandle(p.Process))handlesClosed=false;
     }
     Need(handlesClosed,"launch handle close");
   }
 }
}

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
   readonly OwnedDesktopNative.Spawned p; public readonly uint Id; public readonly long Birth;
   string receiptLine;
   public OwnedDesktopNative.Spawned NativeOriginal {get{return p;}}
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
   void ReadReceipt(System.IO.Stream input,bool isError) {
     byte[] bytes=new byte[8193];int total=0;
     try{
       while(true){int n=input.Read(bytes,total,bytes.Length-total);if(n==0)break;total+=n;if(total>=bytes.Length){lock(sync)bad=true;return;}}
       if(isError){if(total!=0)lock(sync)bad=true;return;}
       int length=total;
       if(length<2||bytes[length-1]!=10){lock(sync)bad=true;return;}
       length--;if(length>0&&bytes[length-1]==13)length--;
       for(int i=0;i<length;i++){if(bytes[i]<32||bytes[i]>126){lock(sync)bad=true;return;}}
       string value=Encoding.ASCII.GetString(bytes,0,length);
       if(!value.StartsWith("MANUS-OWNED-PRODUCT-ACCEPTANCE ",StringComparison.Ordinal)){lock(sync)bad=true;return;}
       lock(sync){if(receiptLine!=null)bad=true;else receiptLine=value;}
     }catch{lock(sync)bad=true;}
     finally{Array.Clear(bytes,0,bytes.Length);try{input.Dispose();}catch{lock(sync)bad=true;}lock(sync){if(isError)stderrEnd=true;else stdoutEnd=true;}}
   }
   public Original(ProcessStartInfo si,bool stream,string desk,IntPtr job,bool suspended,bool receipt,Stopwatch clock) {
     if(stream&&receipt)throw new InvalidOperationException("stream mode");
     p=OwnedDesktopNative.Launch(si,desk,job,suspended,clock);Id=p.Id;Birth=p.Birth;
     try{
       System.IO.Stream stdout=p.Output,stderr=p.Error;
       Thread t1=new Thread(delegate(){if(receipt)ReadReceipt(stdout,false);else ReadBounded(stdout,false,stream);});t1.IsBackground=true;t1.Start();
       Thread t2=new Thread(delegate(){if(receipt)ReadReceipt(stderr,true);else ReadBounded(stderr,true,stream);});t2.IsBackground=true;t2.Start();
     }catch{
       // Constructor failure still owns the exact original process/pipe
       // handles. Stop only that original, then close; caller's own job
       // must separately establish zero. No PID reopen or abandoned launch.
       try{p.Stop();}finally{p.Dispose();}
       throw;
     }
   }
   public bool Identity(){return p.Identity();}
   public bool Live(){return p.Live();}
   public bool Exited(){return p.Exited();}
   public IntPtr Main(){
     if(!Live()||!Desktop())return IntPtr.Zero;
     IntPtr d=OpenInputDesktop(0,false,1);if(d==IntPtr.Zero)return IntPtr.Zero;
     var found=new List<IntPtr>();int count=0;bool ok=true;
     try{
       if(!OwnedDesktopNative.MatchesPrivateInputHandle(d,expectedDesk)||!Desktop())return IntPtr.Zero;
       EnumCallback cb=delegate(IntPtr h,IntPtr arg){
         if(++count>512){ok=false;return false;}
         if(Own(h,this)&&IsWindowVisible(h)&&!IsIconic(h)&&GetWindow(h,4)==IntPtr.Zero)found.Add(h);
         return true;
       };
       bool complete=EnumDesktopWindows(d,cb,IntPtr.Zero);GC.KeepAlive(cb);
       return ok&&complete&&Desktop()&&Live()&&found.Count==1&&Own(found[0],this)?found[0]:IntPtr.Zero;
     }finally{if(!CloseDesktop(d))throw new InvalidOperationException("desktop close");}
   }
   public int ExitCode(){return p.ExitCode();}
   public bool WaitExit(uint ms){return p.WaitExit(ms);}
   public bool Stop(){return p.Stop();}
   public bool EndedStreams(){lock(sync)return stdoutEnd&&stderrEnd;}
   public string Receipt(){lock(sync)return !bad&&stdoutEnd&&stderrEnd?receiptLine:null;}
   public void Resume(Stopwatch clock){p.Resume(clock);}
   public void Dispose(){p.Dispose();}
 }
 static string expectedDesk;
 public static void BindPrivate(string name){
   if(expectedDesk!=null||!OwnedDesktopNative.Current(name))throw new InvalidOperationException("private desktop binding");
   expectedDesk=name;
 }
 public static int Host(){
   Version v=new Version();v.Size=(uint)Marshal.SizeOf(typeof(Version));if(RtlGetVersion(ref v)!=0||v.Major!=10||v.Build<26100)return 0;
   if(!Environment.UserInteractive||Process.GetCurrentProcess().SessionId==0||!Desktop())return 0;
   return v.Product==1?1:2;
 }
 static string ObjectName(IntPtr h){int n;StringBuilder b=new StringBuilder(128);return h!=IntPtr.Zero&&GetUserObjectInformation(h,2,b,256,out n)?b.ToString():"";}
 static bool Desktop(){return OwnedDesktopNative.Current(expectedDesk);}
 public static bool Own(IntPtr h,Original p){
   uint id,id2;if(p==null||!p.Live()||h==IntPtr.Zero||!IsWindow(h))return false;
   uint tid=GetWindowThreadProcessId(h,out id);
   return tid!=0&&id==p.Id&&OwnedDesktopNative.ThreadOn(tid,expectedDesk)&&p.Live()&&IsWindow(h)&&
     GetWindowThreadProcessId(h,out id2)==tid&&id2==id&&OwnedDesktopNative.ThreadOn(tid,expectedDesk)&&p.Live();
 }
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
   List<IntPtr> own=new List<IntPtr>();string refusal=null;int n=0;
   try{
    if(!OwnedDesktopNative.MatchesPrivateInputHandle(d,expectedDesk)||!Desktop())throw new CatalogRefused("catalog_desktop_changed");
    IntPtr shell=GetShellWindow();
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
# Both modes use the same pinned driver bytes. Outer workflow owns an
# independent original-desktop watchdog. This wrapper owns the one actual
# privately contained driver and all of its installer/app/fixture descendants.
function Assert-DriverBytes([IO.FileStream]$stream) {
  Require ($DriverHash -cmatch '^[A-F0-9]{64}$' -and $stream.Length -gt 0 -and $stream.Length -le 200000)
  $memory=[IO.MemoryStream]::new();$sha=[Security.Cryptography.SHA256]::Create()
  try {
    $stream.Position=0;$stream.CopyTo($memory);$bytes=$memory.ToArray()
    Require ($bytes.Length -eq $stream.Length -and $bytes.Length -le 200000)
    $raw=[BitConverter]::ToString($sha.ComputeHash($bytes)).Replace('-','')
    if($raw -ceq $DriverHash){return}
    $utf8=[Text.UTF8Encoding]::new($false,$true);$text=$utf8.GetString($bytes)
    Require (-not $text.StartsWith([string][char]0xfeff,[StringComparison]::Ordinal) -and $text -notmatch "`r(?!`n)")
    $canonical=$utf8.GetBytes($text.Replace("`r`n","`n"))
    Require ([BitConverter]::ToString($sha.ComputeHash($canonical)).Replace('-','') -ceq $DriverHash)
  } finally {$sha.Dispose();$memory.Dispose();$stream.Position=0}
}
function Open-ExactDriver {
  $path=[IO.Path]::GetFullPath($PSCommandPath)
  $item=Get-Item -LiteralPath $path
  Require (-not $item.PSIsContainer -and -not ($item.Attributes -band [IO.FileAttributes]::ReparsePoint))
  $parent=$item.Directory
  while($null -ne $parent){Require (-not ($parent.Attributes -band [IO.FileAttributes]::ReparsePoint));$parent=$parent.Parent}
  $lock=[IO.File]::Open($path,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::Read)
  try{Assert-DriverBytes $lock;return $lock}catch{$lock.Dispose();throw}
}
function Read-ClosedChildReceipt([string]$line) {
  # Trusted exact child emits one ordered compact ASCII JSON record.
  # Exact fixed enum grammar excludes extras, duplicates and arbitrary values.
  $prefix='MANUS-OWNED-PRODUCT-ACCEPTANCE '
  Require ($null -ne $line -and $line.StartsWith($prefix,[StringComparison]::Ordinal) -and $line.Length -le 1400)
  $allowed=[ordered]@{
    host=@('not_run','unsupported_or_noninteractive','workstation_26100_or_newer','server_26100_or_newer')
    install=@('not_run','exact_nsis_payload')
    profile=@('not_run','fresh_private_webview_profile')
    passive=@('not_run','pass')
    empty=@('not_run','refused_still_open','refused_closed','disabled_then_cancelled')
    cancel=@('not_run','pass')
    visual=@('not_run','exact','blocked','wrong')
    invoke=@('not_run','uncertain','returned_one_target_zero_decoy')
    stale=@('not_run','uncertain','unexpected_modal_cancelled','control_unavailable','native_refused_without_modal')
    secret=@('not_run','sole_exact_row')
    cleanup=@('not_run','known_originals_retired','unverified')
    stage=@('host','install','startup','profile','sterile_before_ui','startup_skip_setup','startup_after_skip','startup_window_preview','fixture','passive','empty','cancel','selected_invoke','stale_replacement','complete')
    predicate=@('not_run','none','catalog_native','catalog_stream','catalog_desktop','catalog_liveness','catalog_open_desktop','catalog_enum_bound','catalog_unknown_eligible','catalog_style_uncertain','catalog_enum','catalog_desktop_changed','catalog_close','catalog_callback','catalog_expected_set','catalog_foreground','app_lookup','app_current_identity','app_ancestry','app_coverage','app_invoke','app_wait_foreground')
    result=@('blocked','failed','pass','visual_blocked_after_semantic','cleanup_unverified')
  }
  $pattern='\A\{"schema":1'
  foreach($key in $allowed.Keys){
    $values=($allowed[$key]|ForEach-Object {[Regex]::Escape($_)}) -join '|'
    $pattern+=',"'+$key+'":"(?<'+$key+'>'+ $values +')"'
  }
  $pattern+='\}\z'
  $match=[Regex]::Match($line.Substring($prefix.Length),$pattern,[Text.RegularExpressions.RegexOptions]::CultureInvariant)
  Require $match.Success
  $out=[ordered]@{}
  foreach($key in $allowed.Keys){$out[$key]=$match.Groups[$key].Value}
  if($out.result -cin @('pass','visual_blocked_after_semantic')){
    Require ($out.host -cin @('workstation_26100_or_newer','server_26100_or_newer') -and $out.stage -ceq 'complete' -and
      $out.predicate -ceq 'none' -and $out.install -ceq 'exact_nsis_payload' -and
      $out.profile -ceq 'fresh_private_webview_profile' -and $out.passive -ceq 'pass' -and
      $out.empty -cne 'not_run' -and $out.cancel -ceq 'pass' -and $out.secret -ceq 'sole_exact_row' -and
      $out.invoke -ceq 'returned_one_target_zero_decoy' -and
      $out.stale -cin @('control_unavailable','native_refused_without_modal') -and $out.cleanup -ceq 'known_originals_retired')
    Require ($out.visual -ceq $(if($out.result -ceq 'pass'){'exact'}else{'blocked'}))
  }
  Require ($out.cleanup -cne 'unverified' -or $out.result -ceq 'cleanup_unverified')
  return $out
}
if(-not $PrivateDesktopChild) {
  $desktopScope=$null;$driver=$null;$driverLock=$null;$imageLock=$null
  $prepared=$false;$restored=$false;$zero=$false;$closed=$false;$driverRetired=$true;$driverReceipt=$null
  $watch=[Diagnostics.Stopwatch]::StartNew()
  $outer=[ordered]@{schema=2;host='not_run';install='not_run';profile='not_run';passive='not_run';empty='not_run';cancel='not_run';visual='not_run';invoke='not_run';stale='not_run';secret='not_run';cleanup='not_run';stage='private_desktop';predicate='desktop_host_args';result='blocked';desktop='not_run';desktop_restore='not_run';desktop_cleanup='not_run';token='not_run';desktop_prepare_step='not_run';desktop_cleanup_step='not_run'}
  try{
    Require ($env:GITHUB_ACTIONS -ceq 'true' -and $env:RUNNER_ENVIRONMENT -ceq 'github-hosted' -and $env:RUNNER_OS -ceq 'Windows')
    Require ($AlternateDesktopName -cmatch '^ManusOwnedAcceptance_[0-9a-f]{32}$' -and -not $env:MANUS_OWNED_ACCEPTANCE_CHILD)
    $outer.predicate='desktop_root_fixture'
    $root=[IO.Path]::GetFullPath($PrivateRoot)
    $runner=[IO.Path]::GetFullPath($env:RUNNER_TEMP).TrimEnd('\')+'\'
    Require ($root -ceq $PrivateRoot -and $root.StartsWith($runner,[StringComparison]::OrdinalIgnoreCase))
    $dir=Get-Item -LiteralPath $root
    Require ($dir.PSIsContainer)
    while($null -ne $dir){Require (-not ($dir.Attributes -band [IO.FileAttributes]::ReparsePoint));$dir=$dir.Parent}
    $fixtureExact=[IO.Path]::GetFullPath($FixturePath)
    Require ($fixtureExact -ceq $FixturePath -and $fixtureExact.StartsWith($root.TrimEnd('\')+'\',[StringComparison]::OrdinalIgnoreCase) -and
      $FixtureHash -cmatch '^[A-F0-9]{64}$' -and $InstallerHash -cmatch '^[A-F0-9]{64}$' -and
      (Get-FileHash -LiteralPath $fixtureExact -Algorithm SHA256).Hash -ceq $FixtureHash)
    $outer.predicate='desktop_marker_absence'
    $marker=Join-Path $root 'alternate-owned.ready'
    Require (-not (Test-Path -LiteralPath $marker))
    $outer.predicate='desktop_source_path_hash'
    $scriptExact=[IO.Path]::GetFullPath($PSCommandPath)
    $repo=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\..'))
    Require ($scriptExact -ceq (Join-Path $repo 'tests\native-fixtures\manus_owned_one_control_acceptance.ps1'))
    $driverLock=Open-ExactDriver
    $outer.predicate='desktop_image_hold_hash'
    # Reuse only the exact current trusted Windows PowerShell image.
    $self=[Diagnostics.Process]::GetCurrentProcess()
    try{$image=[IO.Path]::GetFullPath($self.MainModule.FileName)}finally{$self.Dispose()}
    $expectedImage=[IO.Path]::GetFullPath((Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'))
    Require ([Environment]::Is64BitProcess -and $image -ieq $expectedImage)
    $imageLock=[IO.File]::Open($image,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::Read)
    $imageSha=[Security.Cryptography.SHA256]::Create()
    try{$imagePin=[BitConverter]::ToString($imageSha.ComputeHash($imageLock)).Replace('-','');$imageLock.Position=0}
    finally{$imageSha.Dispose()}
    Require ($imagePin -cmatch '^[A-F0-9]{64}$')
    $outer.predicate='desktop_add_type_other'
    try{
      Add-Type -TypeDefinition $native -Language CSharp -ReferencedAssemblies @('System.dll','System.Core.dll','System.Drawing.dll')
    }catch{
      # Classify only two exact Add-Type error IDs; no text, path or raw error leaves this wrapper.
      if($_.FullyQualifiedErrorId -cin @('SOURCE_CODE_ERROR,Microsoft.PowerShell.Commands.AddTypeCommand','COMPILER_ERRORS,Microsoft.PowerShell.Commands.AddTypeCommand')){
        $outer.predicate='desktop_add_type_compile'
      }
      throw
    }
    $outer.predicate='desktop_prepare'
    $outer.desktop='blocked';$outer.token='unverified'
    $outer.token=[OwnedDesktopNative]::TokenLabel()
    Require ($outer.token -cin @('inherited_standard','inherited_elevated'))
    $desktopScope=[OwnedDesktopNative+Scope]::new($AlternateDesktopName)
    $desktopScope.Prepare($watch)
    $outer.desktop_prepare_step=$desktopScope.PreparationStep
    Require ($outer.desktop_prepare_step -ceq 'complete')
    $prepared=$true
    $outer.stage='desktop_driver';$outer.predicate='desktop_spawn'
    $s=New-Object Diagnostics.ProcessStartInfo
    $s.FileName=$image
    $childArgs=@('-NoProfile','-NonInteractive','-File',$scriptExact,'-FixturePath',$fixtureExact,'-FixtureHash',$FixtureHash,
      '-InstallerHash',$InstallerHash,'-PrivateRoot',$root,'-AlternateDesktopName',$AlternateDesktopName,
      '-DriverHash',$DriverHash,'-PrivateDesktopChild')
    $s.Arguments=($childArgs|ForEach-Object {[OwnedDesktopNative]::Quote([string]$_)}) -join ' '
    $s.UseShellExecute=$false;$s.WorkingDirectory=$repo;$s.CreateNoWindow=$true
    $s.RedirectStandardOutput=$true;$s.RedirectStandardError=$true;$s.EnvironmentVariables.Clear()
    $names=@('PATH','PATHEXT','SystemRoot','WINDIR','ComSpec','TEMP','TMP','USERPROFILE','HOME','USERNAME','USERDOMAIN','LOCALAPPDATA','APPDATA','ProgramData','ProgramFiles','ProgramFiles(x86)','CommonProgramFiles','CommonProgramFiles(x86)','SystemDrive','PROCESSOR_ARCHITECTURE','PROCESSOR_IDENTIFIER','NUMBER_OF_PROCESSORS','OS','SESSIONNAME','HOMEDRIVE','HOMEPATH','PUBLIC','GITHUB_ACTIONS','RUNNER_ENVIRONMENT','RUNNER_OS','RUNNER_TEMP')
    foreach($key in $names){$value=[Environment]::GetEnvironmentVariable($key);if($null -ne $value){$s.EnvironmentVariables[$key]=$value}}
    $s.EnvironmentVariables['MANUS_OWNED_ACCEPTANCE_CHILD']=$AlternateDesktopName
    Assert-DriverBytes $driverLock
    $driverRetired=$false
    # One exact child created suspended with creation-time owned JOB_LIST;
    # no other UI or process is admitted into this private job.
    $driver=[OwnedManus+Original]::new($s,$false,$AlternateDesktopName,$desktopScope.Job,$true,$true,$watch)
    Require ([OwnedDesktopNative]::Within($watch) -and $desktopScope.ReadyToSwitch($driver.NativeOriginal) -and [OwnedDesktopNative]::Within($watch))
    $outer.predicate='desktop_ready_marker'
    # Independent outer watchdog proof: absent before launch, CreateNew only
    # after real new desktop/DACL and exact suspended owned job are established.
    # This is not product/consent evidence. It precedes every possible switch.
    $markerBytes=[Text.Encoding]::ASCII.GetBytes("owned:"+$AlternateDesktopName+"`n")
    $readyFile=[IO.File]::Open($marker,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::Read)
    try{$readyFile.Write($markerBytes,0,$markerBytes.Length);$readyFile.Flush($true)}finally{$readyFile.Dispose()}
    $markerItem=Get-Item -LiteralPath $marker
    Require (-not $markerItem.PSIsContainer -and -not ($markerItem.Attributes -band [IO.FileAttributes]::ReparsePoint) -and
      $markerItem.Length -eq $markerBytes.Length -and
      [Convert]::ToBase64String([IO.File]::ReadAllBytes($marker)) -ceq [Convert]::ToBase64String($markerBytes))
    $outer.predicate='desktop_switch'
    $desktopScope.Activate($driver.NativeOriginal,$watch)
    $outer.desktop='private_active_verified'
    $outer.predicate='desktop_resume'
    $driver.Resume($watch)
    $outer.predicate='desktop_driver_timeout'
    $remaining=360000-$watch.ElapsedMilliseconds
    Require ($remaining -gt 0 -and $driver.WaitExit([uint32]$remaining) -and [OwnedDesktopNative]::Within($watch))
    $driverRetired=$true
    $outer.predicate='desktop_child_receipt'
    [void](Wait-Value {$driver.EndedStreams()} 3)
    Require (-not $driver.Bad)
    $driverReceipt=Read-ClosedChildReceipt ($driver.Receipt())
    Require ([OwnedDesktopNative]::Within($watch) -and (($driver.ExitCode() -eq 0) -eq ($driverReceipt.result -ceq 'pass')) -and [OwnedDesktopNative]::Within($watch))
  }catch{
    # Preserve the controller's finite preparation region, never raw fault text.
    if($null -ne $desktopScope -and $outer.desktop_prepare_step -ceq 'not_run'){
      $outer.desktop_prepare_step=$desktopScope.PreparationStep
    }
    # No raw exception or child bytes leave the private wrapper.
    $driverReceipt=$null
  }finally{
    # Inner supervisor stays on the retained original desktop. Restore before
    # possibly blocking on owned child cleanup; independent outer watchdog
    # also enforces actual original input restoration if the wrapper stalls.
    if($null -ne $desktopScope){
      # Normal successful child already retired; settle the exact owned
      # job before restoring if possible. On refusal, unknown or timeout,
      # restore the original promptly, then stop/verify only the owned job.
      $normal=($null -ne $driverReceipt -and $driverRetired -and $driverReceipt.result -ceq 'pass' -and $driverReceipt.cleanup -ceq 'known_originals_retired')
      if($normal){
        try{$zero=$desktopScope.StopJob()}catch{$zero=$false}
        if(-not $zero){$outer.desktop_cleanup_step='job_zero'}
      }
      try{$restored=$desktopScope.Restore()}catch{$restored=$false}
      if(-not $restored -and $outer.desktop_cleanup_step -ceq 'not_run'){$outer.desktop_cleanup_step='original_restore'}
      $outer.desktop_restore=if($restored){'original_restored'}else{'unverified'}
      if(-not $normal){
        try{$zero=$desktopScope.StopJob()}catch{$zero=$false}
        if(-not $zero -and $outer.desktop_cleanup_step -ceq 'not_run'){$outer.desktop_cleanup_step='job_zero'}
      }
      if($null -ne $driver){
        try{
          $driverRetired=$driver.WaitExit(3000)
          [void](Wait-Value {$driver.EndedStreams()} 3)
          if($driver.Bad){$driverRetired=$false}
        }catch{$driverRetired=$false}
        try{$driver.Dispose()}catch{$driverRetired=$false}
      }elseif($prepared -and -not $driverRetired){
        # Unknown spawn still relies on the exact creation-time job; no
        # positive if the retained original driver handle was never obtained.
        $driverRetired=$false
      }
      if(-not $driverRetired -and $outer.desktop_cleanup_step -ceq 'not_run'){$outer.desktop_cleanup_step='driver_retire'}
      try{$closed=$desktopScope.CloseChecked($zero,$restored)}catch{$closed=$false}
      if(-not $closed -and $outer.desktop_cleanup_step -ceq 'not_run'){
        $closeStep=$desktopScope.CleanupStep
        $outer.desktop_cleanup_step=if($closeStep -cin @('job_close','owned_custody','owned_empty','owned_empty_visible','owned_empty_bound','owned_empty_enum_false','owned_empty_exception','owned_close','creator_alive','original_close')){$closeStep}else{'close_unverified'}
      }
      if($outer.desktop_cleanup_step -ceq 'not_run'){
        $outer.desktop_cleanup_step=if($zero -and $restored -and $closed -and $driverRetired){'complete'}else{'close_unverified'}
      }
      $outer.desktop_cleanup=if($prepared -and $zero -and $closed -and $driverRetired){'owned_job_zero_and_desktop_closed'}elseif($prepared -or -not $closed){'unverified'}else{'not_run'}
    }
    if($null -ne $imageLock){
      try{
        $sha=[Security.Cryptography.SHA256]::Create();try{$imageLock.Position=0;Require ([BitConverter]::ToString($sha.ComputeHash($imageLock)).Replace('-','') -ceq $imagePin)}finally{$sha.Dispose()}
      }catch{$driverReceipt=$null}
      try{$imageLock.Dispose()}catch{$driverReceipt=$null}
    }
    if($null -ne $driverLock){try{Assert-DriverBytes $driverLock}catch{$driverReceipt=$null};try{$driverLock.Dispose()}catch{$driverReceipt=$null}}
    if($outer.desktop_restore -ceq 'unverified' -or $outer.desktop_cleanup -ceq 'unverified'){
      $outer.result='cleanup_unverified'
      if($outer.stage -cne 'private_desktop'){$outer.predicate='desktop_cleanup'}
      $driverReceipt=$null
    }
    if($null -ne $driverReceipt -and $driverReceipt.cleanup -ceq 'unverified'){
      $outer.result='cleanup_unverified';$outer.predicate='desktop_child_cleanup';$driverReceipt=$null
    }
    # Never forward a child's positive (or partial effect) on uncertain
    # wrapper job/desktop ownership, cleanup, original restore or output.
    if($null -ne $driverReceipt -and $outer.desktop -ceq 'private_active_verified' -and
       $outer.desktop_restore -ceq 'original_restored' -and $outer.desktop_cleanup -ceq 'owned_job_zero_and_desktop_closed' -and
       $outer.desktop_prepare_step -ceq 'complete' -and $outer.desktop_cleanup_step -ceq 'complete' -and
       $outer.token -cin @('inherited_standard','inherited_elevated')){
      foreach($key in $driverReceipt.Keys){$outer[$key]=$driverReceipt[$key]}
    }
    Write-Output ('MANUS-OWNED-PRODUCT-ACCEPTANCE '+($outer|ConvertTo-Json -Compress -Depth 4))
  }
  if($outer.result -ceq 'pass'){exit 0}else{exit 1}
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
    return [OwnedManus+Original]::new($s,$stream,$AlternateDesktopName,[IntPtr]::Zero,$false,$false,$null)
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
  Require ($PrivateDesktopChild -and $AlternateDesktopName -cmatch '^ManusOwnedAcceptance_[0-9a-f]{32}$' -and
    $env:MANUS_OWNED_ACCEPTANCE_CHILD -ceq $AlternateDesktopName)
  $exactChildSource=Open-ExactDriver
  try{Assert-DriverBytes $exactChildSource}finally{$exactChildSource.Dispose()}
  $privateFull=[IO.Path]::GetFullPath($PrivateRoot)
  $runnerFull=[IO.Path]::GetFullPath($env:RUNNER_TEMP).TrimEnd('\')+'\'
  Require ($privateFull.StartsWith($runnerFull,[StringComparison]::OrdinalIgnoreCase) -and (Test-Path -LiteralPath $privateFull -PathType Container))
  Require (-not ((Get-Item -LiteralPath $privateFull).Attributes -band [IO.FileAttributes]::ReparsePoint))
  Require ($FixtureHash -cmatch '^[A-F0-9]{64}$' -and [IO.Path]::GetFullPath($FixturePath).StartsWith($privateFull.TrimEnd('\')+'\',[StringComparison]::OrdinalIgnoreCase) -and (Test-Path -LiteralPath $FixturePath -PathType Leaf))
  Require ((Get-FileHash -LiteralPath $FixturePath -Algorithm SHA256).Hash -ceq $FixtureHash)
  foreach($assembly in @('UIAutomationClient','UIAutomationTypes','WindowsBase','System.Drawing')){Add-Type -AssemblyName $assembly}
  Add-Type -TypeDefinition $native -Language CSharp -ReferencedAssemblies @('System.dll','System.Core.dll','System.Drawing.dll')
  [OwnedManus]::BindPrivate($AlternateDesktopName)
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
