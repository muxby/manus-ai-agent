// B1 pure wire acceptance only. This diagnostic console has no OS binding,
// process, window, picker, screen, desktop input, network, or file access.
// It must be compiled only with the two exact inert pure B1 files.
using System;

namespace Manus.OwnedMarkerDiagnostic
{
    internal static class OwnedRoleWirePureRunner
    {
        private static int Main(string[] args)
        {
            bool passed = false;
            try
            {
                if (args != null && args.Length == 0)
                {
                    OwnedRoleWirePureCases.VerifyPureCases();
                    passed = true;
                }
            }
            catch (Exception)
            {
                // No exception, synthetic value, path, or message is emitted.
                passed = false;
            }

            try
            {
                Console.WriteLine(passed ? "OWNED_WGC_B1_PURE PASS 6" : "OWNED_WGC_B1_PURE REFUSED");
                return passed ? 0 : 1;
            }
            catch (Exception)
            {
                // Missing or failed output is not a passing receipt.
                return 2;
            }
        }
    }
}
