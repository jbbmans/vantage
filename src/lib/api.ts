/**
 * The client's calls to the Vantage API, one module per server router under ./api/. This file only gathers them, so
 * every page imports them from one place.
 */
export { ApiError, errorText, fieldText, isOffline, sessionExpiresAt, acceptConsent, consentWasAccepted, hasSession, currentReader, markSignedIn, announceSignedOut, startsAt, api, downloadFile } from './api/client.ts';
export type { SignedOutWhy } from './api/client.ts';
export type { SettingHistoryFilter, AnnouncementsResponse, AnnouncementBody, AnnouncementEdit, AccessLogPage } from './api/common.ts';
export * from './api/auth.ts';
export * from './api/me.ts';
export { STORES, getRecord, createRecord, sendQueuedActivity, updateRecord, deleteRecord, restoreRecord, importActivities, counselingStep, amendCounseling, counselingRevisions, counselingWorksheet, counselingPdfUrl, counselingPrintUrl, attachments, uploadAttachment, updateAttachment, deleteAttachment, attachmentUrl, moveRecord, undoMove, recordLineage, keepAsActivity, addComment, discussion, askRequest, answerRequest, withdrawRequest, discussionPeople, editComment, deleteComment, goalContributors, recordExportUrl, reviewDuty, dutyReviews } from './api/records.ts';
export type { Store, DraftRef, CounselingStep, CounselingAmendment, DiscussionHost, DutyReviewBody } from './api/records.ts';
export * from './api/record.ts';
export * from './api/drafts.ts';
export * from './api/work.ts';
export * from './api/correspondence.ts';
export * from './api/org.ts';
export * from './api/teamMessages.ts';
export * from './api/support.ts';
export * from './api/reportCenter.ts';
export * from './api/errorReports.ts';
export * from './api/misc.ts';
export * from './api/platform.ts';
export * from './api/orgs.ts';
export * from './api/demo.ts';
