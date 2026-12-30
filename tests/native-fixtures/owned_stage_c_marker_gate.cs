// HELD source-only fixed suspended role custody and ACK/EOF-only membership. No role resume, command, picker, capture or input.
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
namespace Manus.OwnedMarkerDiagnostic
{
    internal static partial class FixedNativeStartupChecker
    {
        private sealed class FixedRole
        {
            internal readonly string Image,Arguments;
            internal IntPtr Process,Thread,InputHost,OutputHost,ErrorHost;
            internal Own Stamp;
            internal bool Attempted;
            internal FixedRole(string image,string arguments)
            { Image=image;Arguments=arguments; }
        }
        private sealed class SuspendedRoles
        {
            private readonly FixedPaths paths;
            private readonly IntPtr job;
            private readonly uint session;
            private readonly Own checker;
            private readonly FixedRole[] roles;
            private readonly List<IntPtr> book=new List<IntPtr>();
            private readonly byte[] environment;
            internal SuspendedRoles(FixedPaths fixedPaths,IntPtr fixedJob,uint sameSession,Own own)
            {
                Need(NativeHandle(fixedJob) && own.Valid && sameSession!=0);
                paths=fixedPaths;job=fixedJob;session=sameSession;checker=own;
                roles=new FixedRole[]{
                    new FixedRole(paths.MarkerImage,"--owned-marker-a"),
                    new FixedRole(paths.MarkerImage,"--owned-marker-b-decoy"),
                    new FixedRole(paths.RustImage,"--ignored --exact owned_gui_caller::fixed_host_owned_window_capture --test-threads=1")};
                var windows=new StringBuilder(32768);
                uint n=Native.GetWindowsDirectory(windows,(uint)windows.Capacity);
                Need(n>0 && n<(uint)windows.Capacity && n==(uint)windows.Length);
                string root=Physical(windows.ToString(),false);
                // Exact prior four env values, case-insensitively sorted.
                environment=Encoding.Unicode.GetBytes("SystemRoot="+root+"\0TEMP="+paths.OwnedRoot
                    +"\0TMP="+paths.OwnedRoot+"\0WINDIR="+root+"\0\0");
                Need(environment.Length>0 && environment.Length<=65536);
            }
            private IntPtr Adopt(IntPtr handle)
            {
                Need(NativeHandle(handle) && handle!=job && !book.Contains(handle)
                    && handle!=Native.GetStdHandle(-10) && handle!=Native.GetStdHandle(-11)
                    && handle!=Native.GetStdHandle(-12));
                book.Add(handle);return handle;
            }
            private void Release(IntPtr handle)
            {
                Need(book.Remove(handle));Need(Native.CloseHandle(handle));
            }
            private IntPtr Pipe(bool childReads,out IntPtr host,Action live)
            {
                var sec=new Security{Length=24,Inherit=1};
                IntPtr rd,wr;
                live();
                bool ok=Native.CreatePipe(out rd,out wr,ref sec,4096);
                if(ok)
                {
                    if(NativeHandle(rd))Adopt(rd);
                    if(NativeHandle(wr) && wr!=rd)Adopt(wr);
                }
                Need(ok && NativeHandle(rd) && NativeHandle(wr) && rd!=wr);
                IntPtr child=childReads?rd:wr;host=childReads?wr:rd;
                uint a,b;
                live();Need(Native.SetRawHandleInformation(host,1,0)
                    && Native.GetRawHandleInformation(host,out a) && (a&1)==0
                    && Native.GetRawHandleInformation(child,out b) && (b&1)==1
                    && Native.GetRawFileType(host)==FileTypePipe && Native.GetRawFileType(child)==FileTypePipe);
                live();return child;
            }
            private Own RoleIdentity(FixedRole role)
            {
                IntPtr p=role.Process,t=role.Thread;
                Need(NativeHandle(p) && NativeHandle(t) && p!=t && book.Contains(p) && book.Contains(t));
                uint pid=Native.GetProcessId(p),tid=Native.GetThreadId(t),sid,pf,tf;
                FileTime born,exited,kernel,user;bool member;
                Need(pid!=0 && tid!=0 && Native.GetProcessIdOfThread(t)==pid);
                Need(Native.GetProcessTimes(p,out born,out exited,out kernel,out user));
                Need(Native.ProcessIdToSessionId(pid,out sid) && sid==session
                    && Native.GetRawHandleInformation(p,out pf) && (pf&1)==0
                    && Native.GetRawHandleInformation(t,out tf) && (tf&1)==0
                    && Native.IsProcessInJob(p,job,out member) && member
                    && Native.WaitForSingleObject(p,0)==WaitTimeout && Native.WaitForSingleObject(t,0)==WaitTimeout);
                var result=new Own(pid,tid,Birth(born));Need(result.Valid);
                var path=new StringBuilder(32768);uint n=(uint)path.Capacity;
                Need(Native.QueryFullProcessImageName(p,0,path,ref n) && n>0 && n<(uint)path.Capacity
                    && n==(uint)path.Length && EqualPath(path.ToString(),role.Image));
                Need(Native.WaitForSingleObject(p,0)==WaitTimeout && Native.WaitForSingleObject(t,0)==WaitTimeout);
                return result;
            }
            private void LiveRole(FixedRole role,Action live)
            {
                live();Need(role.Attempted && role.Stamp.Valid && role.Stamp.Same(RoleIdentity(role)));live();
            }
            internal void Launch(int index,HeldFile image,Action live)
            {
                Need(index>=0 && index<3);
                for(int i=0;i<3;i++)Need(roles[i].Attempted==(i<index));
                FixedRole role=roles[index];
                live();image.VerifyPath(role.Image);live();
                IntPtr[] ends=new IntPtr[]{Pipe(true,out role.InputHost,live),Pipe(false,out role.OutputHost,live),
                    Pipe(false,out role.ErrorHost,live)};
                Need(ends[0]!=ends[1] && ends[0]!=ends[2] && ends[1]!=ends[2]);
                UIntPtr size=UIntPtr.Zero;
                live();
                Need(!Native.InitializeProcThreadAttributeList(IntPtr.Zero,2,0,ref size)
                    && Marshal.GetLastWin32Error()==122 && size.ToUInt64()>0 && size.ToUInt64()<=65536);
                int capacity=(int)size.ToUInt64();
                IntPtr attributes=IntPtr.Zero,jobs=IntPtr.Zero,handles=IntPtr.Zero;
                GCHandle env=default(GCHandle);bool initialized=false;
                try
                {
                    attributes=Marshal.AllocHGlobal(capacity);
                    Need(NativeHandle(attributes) && attributes.ToInt64()%8==0);
                    Marshal.Copy(new byte[capacity],0,attributes,capacity);
                    live();Need(Native.InitializeProcThreadAttributeList(attributes,2,0,ref size));initialized=true;
                    Need(size.ToUInt64()>0 && size.ToUInt64()<=(ulong)capacity);
                    jobs=Marshal.AllocHGlobal(8);handles=Marshal.AllocHGlobal(24);
                    Need(NativeHandle(jobs) && NativeHandle(handles) && jobs.ToInt64()%8==0 && handles.ToInt64()%8==0);
                    Marshal.WriteIntPtr(jobs,job);
                    for(int i=0;i<3;i++)Marshal.WriteIntPtr(handles,i*8,ends[i]);
                    live();
                    Need(Native.UpdateProcThreadAttribute(attributes,0,new UIntPtr(0x0002000Du),jobs,
                        new UIntPtr(8u),IntPtr.Zero,IntPtr.Zero)
                        && Native.UpdateProcThreadAttribute(attributes,0,new UIntPtr(0x00020002u),handles,
                        new UIntPtr(24u),IntPtr.Zero,IntPtr.Zero));
                    var startup=new StartupEx();
                    startup.Info.Size=112;startup.Info.Flags=0x100;
                    startup.Info.Stdin=ends[0];startup.Info.Stdout=ends[1];startup.Info.Stderr=ends[2];
                    startup.Attributes=attributes;
                    string cmd="\""+role.Image+"\" "+role.Arguments;
                    Need(cmd.Length>0 && cmd.Length<32767);
                    var command=new StringBuilder(cmd);
                    env=GCHandle.Alloc(environment,GCHandleType.Pinned);
                    Need(NativeHandle(env.AddrOfPinnedObject()));
                    ProcessInfo pi;
                    image.VerifyPath(role.Image);live();
                    // One literal suspended creation, never role resume/reopen.
                    role.Attempted=true;
                    bool ok=Native.CreateProcess(role.Image,command,IntPtr.Zero,IntPtr.Zero,true,
                        0x00000004|0x00080000|0x08000000|0x00000400,env.AddrOfPinnedObject(),
                        paths.OwnedRoot,ref startup,out pi);
                    if(ok)
                    {
                        if(NativeHandle(pi.Process))role.Process=Adopt(pi.Process);
                        if(NativeHandle(pi.Thread) && pi.Thread!=pi.Process)role.Thread=Adopt(pi.Thread);
                    }
                    Need(ok && NativeHandle(role.Process) && NativeHandle(role.Thread));live();
                    role.Stamp=RoleIdentity(role);
                    Need(role.Stamp.Pid==pi.Pid && role.Stamp.Tid==pi.Tid
                        && role.Stamp.Pid!=checker.Pid && role.Stamp.Tid!=checker.Tid);
                    for(int i=0;i<index;i++)
                        Need(role.Stamp.Pid!=roles[i].Stamp.Pid && role.Stamp.Tid!=roles[i].Stamp.Tid);
                }
                finally
                {
                    if(initialized)Native.DeleteProcThreadAttributeList(attributes);
                    if(env.IsAllocated)env.Free();
                    if(handles!=IntPtr.Zero)Marshal.FreeHGlobal(handles);
                    if(jobs!=IntPtr.Zero)Marshal.FreeHGlobal(jobs);
                    if(attributes!=IntPtr.Zero)Marshal.FreeHGlobal(attributes);
                }
                foreach(IntPtr end in ends)Release(end);
                LiveRole(role,live);ExactJobCounts(job,(uint)index+1,(uint)index+1);live();
            }
            internal Own[] Validate(Action live)
            {
                var stamps=new Own[3];
                for(int i=0;i<3;i++){LiveRole(roles[i],live);stamps[i]=roles[i].Stamp;}
                Need(DistinctRoles(checker,stamps) && OwnSession(checker)==session);
                return stamps;
            }
            internal void RefusalCleanup(ulong cleanupAt,ulong frequency)
            {
                // Best-effort retained original waits; no inner cleanup claim.
                foreach(FixedRole role in roles)
                {
                    foreach(IntPtr h in new IntPtr[]{role.Process,role.Thread})
                    {
                        if(!NativeHandle(h) || !book.Contains(h))continue;
                        uint remain=0;
                        try
                        {
                            ulong now=QpcNow(frequency);
                            if(now<cleanupAt)remain=(uint)Math.Min(2000UL,(cleanupAt-now)/1000000UL);
                        }
                        catch(Exception) { }
                        try { Native.WaitForSingleObject(h,remain); } catch(Exception) { }
                    }
                }
                for(int i=book.Count-1;i>=0;i--)
                {
                    try { Native.CloseHandle(book[i]); } catch(Exception) { }
                }
                book.Clear();
            }
        }
        private static void AckOnlyMembership(FixedPaths paths,HeldFile marker,HeldFile rust,
            Channel channel,byte[] run,byte[] slot,byte[] image,byte[] checker,byte[] bundle,
            byte[] source,ulong at,ulong frequency,Action guard)
        {
            IntPtr job=IntPtr.Zero;InnerJobWatch watch=null;SuspendedRoles roles=null;
            Own[] stamps=null;Action live=null;AckFault fault=0;
            Action<AckFault> observe=delegate(AckFault next){fault=next;};
            try
            {
                guard();job=Native.CreateJobObject(IntPtr.Zero,null);
                Need(NativeHandle(job));guard();
                uint flags;
                Need(Native.GetRawHandleInformation(job,out flags) && (flags&HandleInherit)==0);
                var limits=new JobExtended();
                limits.Basic.Flags=InnerFlags;limits.Basic.ActiveLimit=3;
                guard();Need(Native.SetInformationJobObject(job,9,ref limits,144));
                JobExtended observed;uint returned;
                Need(Native.QueryJobLimits(job,9,out observed,144,out returned) && returned==144
                    && observed.Basic.Flags==InnerFlags && observed.Basic.ActiveLimit==3);
                ExactJobCounts(job,0,0);guard();
                watch=new InnerJobWatch(job,at,frequency);guard();watch.Start();guard();
                watch.AwaitReady(guard);
                live=delegate{guard();Need(watch.Clear);};
                live();roles=new SuspendedRoles(paths,job,channel.Session,channel.Stamp);live();
                roles.Launch(0,marker,live);roles.Launch(1,marker,live);roles.Launch(2,rust,live);
                stamps=roles.Validate(live);
                ExactJobCounts(job,3,3);live();ExactRoleSet(job,stamps);live();
                Own[] again=roles.Validate(live);
                for(int i=0;i<3;i++)Need(stamps[i].Same(again[i]));
                marker.Verify();rust.Verify();VerifyDpi();live();
                // Same-run parent independently checks all suspended originals.
                byte[] nonce=channel.ReadyAndAck(run,slot,image,checker,bundle,source,at,stamps,live,observe);
                observe(AckFault.GrantedRoles);Own[] granted=roles.Validate(live);
                for(int i=0;i<3;i++)Need(stamps[i].Same(granted[i]));
                ExactJobCounts(job,3,3);live();ExactRoleSet(job,granted);live();
                // All originals remain creation-suspended; no role data or command.
                Own[] final=roles.Validate(live);
                for(int i=0;i<3;i++)Need(stamps[i].Same(final[i]));
                ExactJobCounts(job,3,3);live();ExactRoleSet(job,final);live();
                observe(AckFault.FinalVerify);marker.Verify();rust.Verify();live();
                channel.AckDoneAndRefuse(run,slot,image,checker,bundle,source,at,stamps,nonce,live);
                Need(false);
            }
            catch(Exception)
            {
                if(live!=null&&stamps!=null&&(uint)fault!=0)
                    try { channel.RefusalFault(fault,run,slot,image,checker,bundle,source,at,stamps,live); }
                    catch(Exception) { }
                throw;
            }
            finally
            {
                // Mandatory best effort; outer kill may interrupt inner cleanup.
                ulong cleanupAt=0;
                try { cleanupAt=checked(QpcNow(frequency)+CleanupNs); } catch(Exception) { }
                bool joined=true;
                if(watch!=null)
                {
                    bool signaled;
                    try { joined=watch.SignalAndJoin(cleanupAt,out signaled);if(!signaled)cleanupAt=0; }
                    catch(Exception) { joined=false;cleanupAt=0; }
                }
                // Reterminate same job after joined watcher and returned launch.
                if(joined && NativeHandle(job))
                    try { Native.TerminateJobObject(job,InnerCleanup); } catch(Exception) { }
                if(roles!=null)roles.RefusalCleanup(cleanupAt,frequency);
                if(joined && NativeHandle(job))
                    try { Native.CloseHandle(job); } catch(Exception) { }
                if(joined && watch!=null)
                    try { watch.Dispose(); } catch(Exception) { }
                // All outcomes refuse.
                Need(false);
            }
        }
    }
}
