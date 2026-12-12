// desktop.main 只读方法全量扫描导出
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { openSession, EXPORT_DIR } from './lib/session.mjs';

const OUT = join(EXPORT_DIR, 'desktop');
mkdirSync(OUT, { recursive: true });

const { c } = await openSession();

// 明确只读、无现实副作用的方法。排除会发起流程的(getSharepointSignIn/getSlackLinkUrl/getPhoneAppQrUrl/mint*/dial*)
const METHODS = [
  'getGrokBotUserProfile', 'getCursorAuthStatus', 'getCursorSelectedTeam', 'getCursorUsageSummary',
  'getCursorUsageBreakdown', 'getCursorWeeklyUsage', 'getCursorPersonalPlanInviteSeats',
  'getSandMachines', 'getSandAccess', 'getBoxHostPhase', 'getBoxMigrationStatus',
  'listSecrets', 'listGrokBotSecrets', 'listGrokBotVaultCredentials', 'listGrokBotVaultNeedsTeamSecrets',
  'listTeamBotVaultLogins', 'listGrokBotEmailInboxes', 'listPasskeys',
  'getGrokBotConnectedApps', 'getMcpState', 'getMcpCatalog', 'getEffectivePlugins', 'listUploadedPlugin',
  'listLibraryDocs', 'listLibraryPins', 'listLibraryOrders', 'listLibraryTeamPages',
  'listClientPersistenceKeys', 'listCloudAgentPublishedApps', 'getCloudAgentPublishStatus', 'getCloudAgentPublishProposals',
  'getServerPinnedAgents', 'listGrokBotTeamAgents', 'listGrokBotAgentInvites',
  'getGrokBotSlackInstallState', 'getGrokBotTeamsInstallState', 'listSlackLinkedWorkspaces', 'isSlackLinked',
  'listGrokBotMessagingLinkedPhones', 'listGrokBotMessagingTrustedGroups', 'getGrokBotMessagingLinkStatus',
  'getGrokBotXStatus', 'getXToolAccess', 'getCredentialsState', 'listComputerUseAllowedApps',
  'getComputerProxyAccess', 'listCursorAccounts', 'listCursorTeamMemberships', 'listCursorTeamMembers',
  'getGrokBotTermsRecord', 'getOnboardingSeen', 'getCursorTrainingSetting', 'getCursorPrivacyModeEnabled',
  'getDesktopNotificationPreferences', 'getGrokBotGlobalPreference', 'getGrokBotConnectorSharedSpaceAllowlist',
  'listGrokBotTryOnImages', 'getGrokBotDefaultPaymentMethod', 'getMicrosoftTeamsAccountLinkStatus',
  'getVoiceCallEngine', 'listGrokBotMeetingAccounts', 'getFinanceOverview', 'getAppAccessList',
  'getCursorEnterpriseUsage', 'getCursorBonfireStatus', 'getTeamTailnet', 'getPersonalTailnetExitNode',
  'readDeviceToolPermission', 'readComputerUsePermissions', 'getLocalToolPermission', 'getMcpTeamCatalog',
  'listMessagesAllowedRecipients', 'getMessagesCapabilities', 'getGrokBotMessagingPrompt',
];

const results = {};
for (const m of METHODS) {
  if (!m) continue;
  try {
    const r = await c.eval(`(async()=>{ try { return {ok: await window.desktop.main[${JSON.stringify(m)}]({})} } catch(e){ const s=e.message||String(e); if(/invalid-args|must be/.test(s)) { try { return {ok: await window.desktop.main[${JSON.stringify(m)}]()} } catch(e2){ return {err:(e2.message||String(e2)).slice(0,150)} } } return {err:s.slice(0,150)} } })()`);
    if (r && r.ok !== undefined) {
      writeFileSync(join(OUT, `${m}.json`), JSON.stringify(r.ok, null, 2));
      const size = JSON.stringify(r.ok).length;
      console.log(`ok ${m} (${size}b)`);
    } else {
      console.log(`-- ${m}: ${r?.err || 'empty'}`);
    }
  } catch (e) {
    console.log(`XX ${m}: ${e.message.slice(0, 100)}`);
  }
}
console.log('SWEEP DONE');
process.exit(0);
