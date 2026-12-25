import React from 'react';
import { X, ShieldCheck, ExternalLink, Mail, Globe, Building2 } from 'lucide-react';

interface PrivacyPolicyModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const PrivacyPolicyModal: React.FC<PrivacyPolicyModalProps> = ({ isOpen, onClose }) => {
  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-labelledby="privacy-policy-title"
    >
      <div className="w-full max-w-2xl max-h-[88vh] rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-white/15 shadow-2xl flex flex-col overflow-hidden animate-happer-pop">
        {/* Header */}
        <div className="p-5 sm:p-6 border-b border-neutral-200/80 dark:border-white/10 flex items-center justify-between shrink-0 bg-neutral-50/70 dark:bg-neutral-900/70">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-[#FCCD31]/20 flex items-center justify-center text-[#8F6300] dark:text-[#FCCD31]">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div>
              <h2 id="privacy-policy-title" className="text-base sm:text-lg font-bold text-neutral-900 dark:text-neutral-100">
                Privacy Policy – Happer by OpenOS
              </h2>
              <p className="text-xs text-neutral-500 dark:text-neutral-400">
                Last Updated: November 5, 2026
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Privacy Policy"
            className="p-2 rounded-xl text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-white/10 transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Scrollable Policy Content */}
        <div className="p-6 overflow-y-auto space-y-6 text-xs sm:text-sm text-neutral-700 dark:text-neutral-300 leading-relaxed divide-y divide-neutral-200/60 dark:divide-white/10">
          {/* Section 1 */}
          <div className="space-y-2 pt-2 first:pt-0">
            <h3 className="font-bold text-neutral-900 dark:text-neutral-100 text-sm sm:text-base">
              1. Introduction
            </h3>
            <p>
              Happer by OpenOS is a social networking platform operated by OpenOS. We respect your privacy and are committed to protecting your personal information.
            </p>
            <p>
              This Privacy Policy explains what information we collect, how we use it, and how we protect it when you use Happer by OpenOS.
            </p>
          </div>

          {/* Section 2 */}
          <div className="space-y-2 pt-4">
            <h3 className="font-bold text-neutral-900 dark:text-neutral-100 text-sm sm:text-base">
              2. Information We Collect
            </h3>
            <p>Depending on the features you use, we may collect:</p>
            <ul className="list-disc pl-5 space-y-1">
              <li><strong>Account information:</strong> Username, email address and authentication information.</li>
              <li><strong>Profile information:</strong> Display name, biography and profile picture.</li>
              <li><strong>User-generated content:</strong> Posts, comments, uploaded images and messages.</li>
              <li><strong>Technical information:</strong> Device information, browser details, IP address and diagnostic information.</li>
              <li><strong>Usage information:</strong> Interactions with platform features and settings.</li>
            </ul>
          </div>

          {/* Section 3 */}
          <div className="space-y-2 pt-4">
            <h3 className="font-bold text-neutral-900 dark:text-neutral-100 text-sm sm:text-base">
              3. Firebase Services
            </h3>
            <p>
              Happer by OpenOS uses Google Firebase infrastructure for certain application functions.
            </p>
            <p>
              Depending on the Firebase services enabled, these may include authentication, database storage, file storage and application-related services.
            </p>
            <p>
              Information processed through Firebase is subject to Google&apos;s applicable privacy policies.
            </p>
            <a
              href="https://policies.google.com/privacy"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 text-[#8F6300] dark:text-[#FCCD31] hover:underline font-medium"
            >
              Google Privacy Policy <ExternalLink className="w-3.5 h-3.5" />
            </a>
          </div>

          {/* Section 4 */}
          <div className="space-y-2 pt-4">
            <h3 className="font-bold text-neutral-900 dark:text-neutral-100 text-sm sm:text-base">
              4. How We Use Information
            </h3>
            <p>We may use collected information to:</p>
            <ul className="list-disc pl-5 space-y-1">
              <li>Create and manage user accounts.</li>
              <li>Provide social networking features.</li>
              <li>Display profiles and user-generated content.</li>
              <li>Enable communication between users.</li>
              <li>Maintain platform security.</li>
              <li>Diagnose technical issues and improve performance.</li>
              <li>Prevent spam, abuse and unauthorized access.</li>
            </ul>
          </div>

          {/* Section 5 */}
          <div className="space-y-2 pt-4">
            <h3 className="font-bold text-neutral-900 dark:text-neutral-100 text-sm sm:text-base">
              5. Sharing of Information
            </h3>
            <p>We do not sell users&apos; personal information.</p>
            <p>
              Information may be processed by service providers, including Google Firebase, where necessary to operate the platform.
            </p>
            <p>
              Content that users choose to publish publicly may be visible to other users.
            </p>
          </div>

          {/* Section 6 */}
          <div className="space-y-2 pt-4">
            <h3 className="font-bold text-neutral-900 dark:text-neutral-100 text-sm sm:text-base">
              6. Data Security
            </h3>
            <p>
              We use reasonable technical and organizational measures to protect information against unauthorized access, loss, misuse or alteration.
            </p>
            <p>
              However, no online service can guarantee absolute security.
            </p>
          </div>

          {/* Section 7 */}
          <div className="space-y-2 pt-4">
            <h3 className="font-bold text-neutral-900 dark:text-neutral-100 text-sm sm:text-base">
              7. Data Retention and Account Deletion
            </h3>
            <p>
              We retain information for as long as necessary to provide our services and meet applicable legal or operational requirements.
            </p>
            <p>
              Users may request account deletion or removal of personal information by contacting our support team.
            </p>
            <p>
              Some information may remain temporarily in backups or where retention is legally required.
            </p>
          </div>

          {/* Section 8 */}
          <div className="space-y-2 pt-4">
            <h3 className="font-bold text-neutral-900 dark:text-neutral-100 text-sm sm:text-base">
              8. Children&apos;s Privacy
            </h3>
            <p>
              Happer by OpenOS is not intended for children below the minimum age permitted by applicable laws.
            </p>
            <p>
              We do not knowingly collect personal information from children where such collection is prohibited.
            </p>
          </div>

          {/* Section 9 */}
          <div className="space-y-2 pt-4">
            <h3 className="font-bold text-neutral-900 dark:text-neutral-100 text-sm sm:text-base">
              9. Your Privacy Rights
            </h3>
            <p>Depending on your location and applicable laws, you may have rights to:</p>
            <ul className="list-disc pl-5 space-y-1">
              <li>Request access to your personal information.</li>
              <li>Request correction of inaccurate information.</li>
              <li>Request deletion of your personal information.</li>
              <li>Withdraw consent where applicable.</li>
              <li>Ask questions about how your information is processed.</li>
            </ul>
          </div>

          {/* Section 10 */}
          <div className="space-y-2 pt-4">
            <h3 className="font-bold text-neutral-900 dark:text-neutral-100 text-sm sm:text-base">
              10. Changes to This Policy
            </h3>
            <p>
              We may update this Privacy Policy when our services or privacy practices change. Updates will be published on this page with a revised date.
            </p>
          </div>

          {/* Section 11 */}
          <div className="space-y-3 pt-4 bg-neutral-50 dark:bg-neutral-800/50 p-4 rounded-2xl border border-neutral-200 dark:border-white/10">
            <h3 className="font-bold text-neutral-900 dark:text-neutral-100 text-sm sm:text-base">
              11. Contact Us
            </h3>
            <p className="text-xs text-neutral-500">For privacy questions, requests or concerns:</p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
              <div className="flex items-center gap-2">
                <Building2 className="w-4 h-4 text-[#8F6300] dark:text-[#FCCD31] shrink-0" />
                <span><strong>Organization:</strong> OpenOS</span>
              </div>
              <div className="flex items-center gap-2">
                <Globe className="w-4 h-4 text-[#8F6300] dark:text-[#FCCD31] shrink-0" />
                <span><strong>Product:</strong> Happer by OpenOS</span>
              </div>
              <div className="flex items-center gap-2">
                <ExternalLink className="w-4 h-4 text-[#8F6300] dark:text-[#FCCD31] shrink-0" />
                <span>
                  <strong>Website:</strong>{' '}
                  <a href="https://happer.ai.studio/" target="_blank" rel="noopener noreferrer" className="text-[#8F6300] dark:text-[#FCCD31] hover:underline">
                    https://happer.ai.studio/
                  </a>
                </span>
              </div>
              <div className="flex items-center gap-2">
                <Mail className="w-4 h-4 text-[#8F6300] dark:text-[#FCCD31] shrink-0" />
                <span>
                  <strong>Support Email:</strong>{' '}
                  <a href="mailto:minhajanimates@gmail.com" className="text-[#8F6300] dark:text-[#FCCD31] hover:underline">
                    minhajanimates@gmail.com
                  </a>
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="p-4 sm:p-5 border-t border-neutral-200/80 dark:border-white/10 flex justify-end shrink-0 bg-neutral-50/70 dark:bg-neutral-900/70">
          <button
            type="button"
            onClick={onClose}
            className="px-5 py-2.5 rounded-xl bg-[#FCCD31] hover:bg-[#EBB915] text-[#141413] text-xs font-bold cursor-pointer transition-colors shadow-md"
          >
            I Understand
          </button>
        </div>
      </div>
    </div>
  );
};
