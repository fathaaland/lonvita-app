import * as migration_20260810_142000_initial from './20260810_142000_initial';
import * as migration_20260904_183219_phase0_organizer_role_multi_category from './20260904_183219_phase0_organizer_role_multi_category';
import * as migration_20260904_190201_phase1_event_model_organizations_stripe_removal from './20260904_190201_phase1_event_model_organizations_stripe_removal';
import * as migration_20260904_191230_phase2_organizer_volunteer_requests from './20260904_191230_phase2_organizer_volunteer_requests';
import * as migration_20260904_194152_phase4_location_mandatory from './20260904_194152_phase4_location_mandatory';
import * as migration_20260904_195210_phase5_notifications from './20260904_195210_phase5_notifications';
import * as migration_20260904_205318_phase6_event_location_radius from './20260904_205318_phase6_event_location_radius';
import * as migration_20260914_185435_notes_tuning from './20260914_185435_notes_tuning';
import * as migration_20260914_203243_event_image_position from './20260914_203243_event_image_position';
import * as migration_20260917_173648_remove_anyone_rule_for_creation from './20260917_173648_remove_anyone_rule_for_creation';
import * as migration_20260921_142125_add_event_is_hidden from './20260921_142125_add_event_is_hidden';
import * as migration_20260923_121410_remove_organizations from './20260923_121410_remove_organizations';
import * as migration_20260923_130134_add_organizer_request_reason from './20260923_130134_add_organizer_request_reason';
import * as migration_20260923_133301_add_event_deletion_requests from './20260923_133301_add_event_deletion_requests';
import * as migration_20260923_141549_add_organizations from './20260923_141549_add_organizations';
import * as migration_20260923_153833_obec_organizations from './20260923_153833_obec_organizations';
import * as migration_20260927_170152_add_exports from './20260927_170152_add_exports';
import * as migration_20260928_213410_add_profile_avatars from './20260928_213410_add_profile_avatars';
import * as migration_20261002_121205_co_organizing_invitations from './20261002_121205_co_organizing_invitations';
import * as migration_20261002_133958_organization_avatars from './20261002_133958_organization_avatars';
import * as migration_20261002_140448_volunteer_pool_contact from './20261002_140448_volunteer_pool_contact';
import * as migration_20261002_141202_volunteer_invitations from './20261002_141202_volunteer_invitations';
import * as migration_20261002_144539_volunteer_map_and_ratings from './20261002_144539_volunteer_map_and_ratings';
import * as migration_20261003_084807_volunteer_applications from './20261003_084807_volunteer_applications';
import * as migration_20261003_103017_organization_description from './20261003_103017_organization_description';
import * as migration_20261003_121542_review_complaints from './20261003_121542_review_complaints';
import * as migration_20261003_130458_remove_volunteer_flag_requests from './20261003_130458_remove_volunteer_flag_requests';
import * as migration_20261004_081355_co_organizer_removal from './20261004_081355_co_organizer_removal';
import * as migration_20261004_142135_obec_left_at from './20261004_142135_obec_left_at';
import * as migration_20261004_194744_registration_cutoff from './20261004_194744_registration_cutoff';
import * as migration_20261005_153854_account_anonymization from './20261005_153854_account_anonymization';
import * as migration_20261007_145308_participant_reliability from './20261007_145308_participant_reliability';
import * as migration_20261010_090710_pool_invitations from './20261010_090710_pool_invitations';
import * as migration_20261011_120000_normalize_profile_phones from './20261011_120000_normalize_profile_phones';
import * as migration_20261011_200000_data_retention_audit_log from './20261011_200000_data_retention_audit_log';
import * as migration_20261012_123737_schema_cleanup from './20261012_123737_schema_cleanup';
import * as migration_20261012_125500_roles_and_recurrence_cleanup from './20261012_125500_roles_and_recurrence_cleanup';
import * as migration_20261024_093154_event_import from './20261024_093154_event_import';
import * as migration_20261024_144847_system_logs_security_events from './20261024_144847_system_logs_security_events';
import * as migration_20261024_195157_import_robots_progress_admin from './20261024_195157_import_robots_progress_admin';
import * as migration_20261024_204626_event_drafts from './20261024_204626_event_drafts';
import * as migration_20261024_205849_microregions from './20261024_205849_microregions';
import * as migration_20261025_101559_deletion_request_neighbour_obce from './20261025_101559_deletion_request_neighbour_obce';
import * as migration_20261026_170350_municipality_services from './20261026_170350_municipality_services';
import * as migration_20261102_155104_billing_packages from './20261102_155104_billing_packages';
import * as migration_20261102_162118_drop_monthly_service_prices from './20261102_162118_drop_monthly_service_prices';
import * as migration_20261102_200114_compliance_register from './20261102_200114_compliance_register';
import * as migration_20261107_105007_production_hardening from './20261107_105007_production_hardening';
import * as migration_20261108_140730_payload_3_93 from './20261108_140730_payload_3_93';
import * as migration_20261109_220000_audit_register_wording from './20261109_220000_audit_register_wording';
import * as migration_20261110_120000_security_events_guard from './20261110_120000_security_events_guard';
import * as migration_20261112_085410_scraping_pricing from './20261112_085410_scraping_pricing';
import * as migration_20261112_120543_drop_sms_overage_allowed from './20261112_120543_drop_sms_overage_allowed';
import * as migration_20261113_181853_age_15_plus_declaration from './20261113_181853_age_15_plus_declaration';
import * as migration_20261114_084909_billing_read_only from './20261114_084909_billing_read_only';
import * as migration_20261114_092554_contract_end from './20261114_092554_contract_end';
import * as migration_20261114_100345_erasure_confirmation from './20261114_100345_erasure_confirmation';
import * as migration_20261114_102057_licence_paid_until from './20261114_102057_licence_paid_until';
import * as migration_20261114_105958_sms_overage_cap from './20261114_105958_sms_overage_cap';
import * as migration_20261114_160720_pricing_2027 from './20261114_160720_pricing_2027';
import * as migration_20261121_061600_volunteer_pool_access from './20261121_061600_volunteer_pool_access';
import * as migration_20261121_073931_email_notification_categories from './20261121_073931_email_notification_categories';
import * as migration_20261121_081033_sms_organization from './20261121_081033_sms_organization';
import * as migration_20261122_213731_email_verified_at from './20261122_213731_email_verified_at';
import * as migration_20261201_203830_event_tips_digest from './20261201_203830_event_tips_digest';
import * as migration_20261204_145142_import_browser_defaults from './20261204_145142_import_browser_defaults';
import * as migration_20261204_174330_import_manual_api_format from './20261204_174330_import_manual_api_format';
import * as migration_20261205_133026_growth_band_approval from './20261205_133026_growth_band_approval';
import * as migration_20261206_120706_phase1_read_path_indexes from './20261206_120706_phase1_read_path_indexes';
import * as migration_20261206_120854_phase1_operational_switches from './20261206_120854_phase1_operational_switches';
import * as migration_20261206_134409_phase3_registrations_pause from './20261206_134409_phase3_registrations_pause';
import * as migration_20261206_170814_favorites from './20261206_170814_favorites';
import * as migration_20261207_160000_profile_photo_alt_without_name from './20261207_160000_profile_photo_alt_without_name';
import * as migration_20261207_170000_admin_totp from './20261207_170000_admin_totp';
import * as migration_20261207_213718_notification_about_users from './20261207_213718_notification_about_users';
import * as migration_20261211_150535_package_orders_email_usage from './20261211_150535_package_orders_email_usage';
import * as migration_20261212_101707_email_undeliverable from './20261212_101707_email_undeliverable';
import * as migration_20261213_134358_ai_credit from './20261213_134358_ai_credit';
import * as migration_20261214_090414_shorten_deletion_request_fk from './20261214_090414_shorten_deletion_request_fk';
import * as migration_20261230_090141_legal_alignment from './20261230_090141_legal_alignment';

export const migrations = [
  {
    up: migration_20260810_142000_initial.up,
    down: migration_20260810_142000_initial.down,
    name: '20260810_142000_initial',
  },
  {
    up: migration_20260904_183219_phase0_organizer_role_multi_category.up,
    down: migration_20260904_183219_phase0_organizer_role_multi_category.down,
    name: '20260904_183219_phase0_organizer_role_multi_category',
  },
  {
    up: migration_20260904_190201_phase1_event_model_organizations_stripe_removal.up,
    down: migration_20260904_190201_phase1_event_model_organizations_stripe_removal.down,
    name: '20260904_190201_phase1_event_model_organizations_stripe_removal',
  },
  {
    up: migration_20260904_191230_phase2_organizer_volunteer_requests.up,
    down: migration_20260904_191230_phase2_organizer_volunteer_requests.down,
    name: '20260904_191230_phase2_organizer_volunteer_requests',
  },
  {
    up: migration_20260904_194152_phase4_location_mandatory.up,
    down: migration_20260904_194152_phase4_location_mandatory.down,
    name: '20260904_194152_phase4_location_mandatory',
  },
  {
    up: migration_20260904_195210_phase5_notifications.up,
    down: migration_20260904_195210_phase5_notifications.down,
    name: '20260904_195210_phase5_notifications',
  },
  {
    up: migration_20260904_205318_phase6_event_location_radius.up,
    down: migration_20260904_205318_phase6_event_location_radius.down,
    name: '20260904_205318_phase6_event_location_radius',
  },
  {
    up: migration_20260914_185435_notes_tuning.up,
    down: migration_20260914_185435_notes_tuning.down,
    name: '20260914_185435_notes_tuning',
  },
  {
    up: migration_20260914_203243_event_image_position.up,
    down: migration_20260914_203243_event_image_position.down,
    name: '20260914_203243_event_image_position',
  },
  {
    up: migration_20260917_173648_remove_anyone_rule_for_creation.up,
    down: migration_20260917_173648_remove_anyone_rule_for_creation.down,
    name: '20260917_173648_remove_anyone_rule_for_creation',
  },
  {
    up: migration_20260921_142125_add_event_is_hidden.up,
    down: migration_20260921_142125_add_event_is_hidden.down,
    name: '20260921_142125_add_event_is_hidden',
  },
  {
    up: migration_20260923_121410_remove_organizations.up,
    down: migration_20260923_121410_remove_organizations.down,
    name: '20260923_121410_remove_organizations',
  },
  {
    up: migration_20260923_130134_add_organizer_request_reason.up,
    down: migration_20260923_130134_add_organizer_request_reason.down,
    name: '20260923_130134_add_organizer_request_reason',
  },
  {
    up: migration_20260923_133301_add_event_deletion_requests.up,
    down: migration_20260923_133301_add_event_deletion_requests.down,
    name: '20260923_133301_add_event_deletion_requests',
  },
  {
    up: migration_20260923_141549_add_organizations.up,
    down: migration_20260923_141549_add_organizations.down,
    name: '20260923_141549_add_organizations',
  },
  {
    up: migration_20260923_153833_obec_organizations.up,
    down: migration_20260923_153833_obec_organizations.down,
    name: '20260923_153833_obec_organizations',
  },
  {
    up: migration_20260927_170152_add_exports.up,
    down: migration_20260927_170152_add_exports.down,
    name: '20260927_170152_add_exports',
  },
  {
    up: migration_20260928_213410_add_profile_avatars.up,
    down: migration_20260928_213410_add_profile_avatars.down,
    name: '20260928_213410_add_profile_avatars',
  },
  {
    up: migration_20261002_121205_co_organizing_invitations.up,
    down: migration_20261002_121205_co_organizing_invitations.down,
    name: '20261002_121205_co_organizing_invitations',
  },
  {
    up: migration_20261002_133958_organization_avatars.up,
    down: migration_20261002_133958_organization_avatars.down,
    name: '20261002_133958_organization_avatars',
  },
  {
    up: migration_20261002_140448_volunteer_pool_contact.up,
    down: migration_20261002_140448_volunteer_pool_contact.down,
    name: '20261002_140448_volunteer_pool_contact',
  },
  {
    up: migration_20261002_141202_volunteer_invitations.up,
    down: migration_20261002_141202_volunteer_invitations.down,
    name: '20261002_141202_volunteer_invitations',
  },
  {
    up: migration_20261002_144539_volunteer_map_and_ratings.up,
    down: migration_20261002_144539_volunteer_map_and_ratings.down,
    name: '20261002_144539_volunteer_map_and_ratings',
  },
  {
    up: migration_20261003_084807_volunteer_applications.up,
    down: migration_20261003_084807_volunteer_applications.down,
    name: '20261003_084807_volunteer_applications',
  },
  {
    up: migration_20261003_103017_organization_description.up,
    down: migration_20261003_103017_organization_description.down,
    name: '20261003_103017_organization_description',
  },
  {
    up: migration_20261003_121542_review_complaints.up,
    down: migration_20261003_121542_review_complaints.down,
    name: '20261003_121542_review_complaints',
  },
  {
    up: migration_20261003_130458_remove_volunteer_flag_requests.up,
    down: migration_20261003_130458_remove_volunteer_flag_requests.down,
    name: '20261003_130458_remove_volunteer_flag_requests',
  },
  {
    up: migration_20261004_081355_co_organizer_removal.up,
    down: migration_20261004_081355_co_organizer_removal.down,
    name: '20261004_081355_co_organizer_removal',
  },
  {
    up: migration_20261004_142135_obec_left_at.up,
    down: migration_20261004_142135_obec_left_at.down,
    name: '20261004_142135_obec_left_at',
  },
  {
    up: migration_20261004_194744_registration_cutoff.up,
    down: migration_20261004_194744_registration_cutoff.down,
    name: '20261004_194744_registration_cutoff',
  },
  {
    up: migration_20261005_153854_account_anonymization.up,
    down: migration_20261005_153854_account_anonymization.down,
    name: '20261005_153854_account_anonymization',
  },
  {
    up: migration_20261007_145308_participant_reliability.up,
    down: migration_20261007_145308_participant_reliability.down,
    name: '20261007_145308_participant_reliability',
  },
  {
    up: migration_20261010_090710_pool_invitations.up,
    down: migration_20261010_090710_pool_invitations.down,
    name: '20261010_090710_pool_invitations',
  },
  {
    up: migration_20261011_120000_normalize_profile_phones.up,
    down: migration_20261011_120000_normalize_profile_phones.down,
    name: '20261011_120000_normalize_profile_phones',
  },
  {
    up: migration_20261011_200000_data_retention_audit_log.up,
    down: migration_20261011_200000_data_retention_audit_log.down,
    name: '20261011_200000_data_retention_audit_log',
  },
  {
    up: migration_20261012_123737_schema_cleanup.up,
    down: migration_20261012_123737_schema_cleanup.down,
    name: '20261012_123737_schema_cleanup',
  },
  {
    up: migration_20261012_125500_roles_and_recurrence_cleanup.up,
    down: migration_20261012_125500_roles_and_recurrence_cleanup.down,
    name: '20261012_125500_roles_and_recurrence_cleanup',
  },
  {
    up: migration_20261024_093154_event_import.up,
    down: migration_20261024_093154_event_import.down,
    name: '20261024_093154_event_import',
  },
  {
    up: migration_20261024_144847_system_logs_security_events.up,
    down: migration_20261024_144847_system_logs_security_events.down,
    name: '20261024_144847_system_logs_security_events',
  },
  {
    up: migration_20261024_195157_import_robots_progress_admin.up,
    down: migration_20261024_195157_import_robots_progress_admin.down,
    name: '20261024_195157_import_robots_progress_admin',
  },
  {
    up: migration_20261024_204626_event_drafts.up,
    down: migration_20261024_204626_event_drafts.down,
    name: '20261024_204626_event_drafts',
  },
  {
    up: migration_20261024_205849_microregions.up,
    down: migration_20261024_205849_microregions.down,
    name: '20261024_205849_microregions',
  },
  {
    up: migration_20261025_101559_deletion_request_neighbour_obce.up,
    down: migration_20261025_101559_deletion_request_neighbour_obce.down,
    name: '20261025_101559_deletion_request_neighbour_obce',
  },
  {
    up: migration_20261026_170350_municipality_services.up,
    down: migration_20261026_170350_municipality_services.down,
    name: '20261026_170350_municipality_services',
  },
  {
    up: migration_20261102_155104_billing_packages.up,
    down: migration_20261102_155104_billing_packages.down,
    name: '20261102_155104_billing_packages',
  },
  {
    up: migration_20261102_162118_drop_monthly_service_prices.up,
    down: migration_20261102_162118_drop_monthly_service_prices.down,
    name: '20261102_162118_drop_monthly_service_prices',
  },
  {
    up: migration_20261102_200114_compliance_register.up,
    down: migration_20261102_200114_compliance_register.down,
    name: '20261102_200114_compliance_register',
  },
  {
    up: migration_20261107_105007_production_hardening.up,
    down: migration_20261107_105007_production_hardening.down,
    name: '20261107_105007_production_hardening',
  },
  {
    up: migration_20261108_140730_payload_3_93.up,
    down: migration_20261108_140730_payload_3_93.down,
    name: '20261108_140730_payload_3_93',
  },
  {
    up: migration_20261109_220000_audit_register_wording.up,
    down: migration_20261109_220000_audit_register_wording.down,
    name: '20261109_220000_audit_register_wording',
  },
  {
    up: migration_20261110_120000_security_events_guard.up,
    down: migration_20261110_120000_security_events_guard.down,
    name: '20261110_120000_security_events_guard',
  },
  {
    up: migration_20261112_085410_scraping_pricing.up,
    down: migration_20261112_085410_scraping_pricing.down,
    name: '20261112_085410_scraping_pricing',
  },
  {
    up: migration_20261112_120543_drop_sms_overage_allowed.up,
    down: migration_20261112_120543_drop_sms_overage_allowed.down,
    name: '20261112_120543_drop_sms_overage_allowed',
  },
  {
    up: migration_20261113_181853_age_15_plus_declaration.up,
    down: migration_20261113_181853_age_15_plus_declaration.down,
    name: '20261113_181853_age_15_plus_declaration',
  },
  {
    up: migration_20261114_084909_billing_read_only.up,
    down: migration_20261114_084909_billing_read_only.down,
    name: '20261114_084909_billing_read_only',
  },
  {
    up: migration_20261114_092554_contract_end.up,
    down: migration_20261114_092554_contract_end.down,
    name: '20261114_092554_contract_end',
  },
  {
    up: migration_20261114_100345_erasure_confirmation.up,
    down: migration_20261114_100345_erasure_confirmation.down,
    name: '20261114_100345_erasure_confirmation',
  },
  {
    up: migration_20261114_102057_licence_paid_until.up,
    down: migration_20261114_102057_licence_paid_until.down,
    name: '20261114_102057_licence_paid_until',
  },
  {
    up: migration_20261114_105958_sms_overage_cap.up,
    down: migration_20261114_105958_sms_overage_cap.down,
    name: '20261114_105958_sms_overage_cap',
  },
  {
    up: migration_20261114_160720_pricing_2027.up,
    down: migration_20261114_160720_pricing_2027.down,
    name: '20261114_160720_pricing_2027',
  },
  {
    up: migration_20261121_061600_volunteer_pool_access.up,
    down: migration_20261121_061600_volunteer_pool_access.down,
    name: '20261121_061600_volunteer_pool_access',
  },
  {
    up: migration_20261121_073931_email_notification_categories.up,
    down: migration_20261121_073931_email_notification_categories.down,
    name: '20261121_073931_email_notification_categories',
  },
  {
    up: migration_20261121_081033_sms_organization.up,
    down: migration_20261121_081033_sms_organization.down,
    name: '20261121_081033_sms_organization',
  },
  {
    up: migration_20261122_213731_email_verified_at.up,
    down: migration_20261122_213731_email_verified_at.down,
    name: '20261122_213731_email_verified_at',
  },
  {
    up: migration_20261201_203830_event_tips_digest.up,
    down: migration_20261201_203830_event_tips_digest.down,
    name: '20261201_203830_event_tips_digest',
  },
  {
    up: migration_20261204_145142_import_browser_defaults.up,
    down: migration_20261204_145142_import_browser_defaults.down,
    name: '20261204_145142_import_browser_defaults',
  },
  {
    up: migration_20261204_174330_import_manual_api_format.up,
    down: migration_20261204_174330_import_manual_api_format.down,
    name: '20261204_174330_import_manual_api_format',
  },
  {
    up: migration_20261205_133026_growth_band_approval.up,
    down: migration_20261205_133026_growth_band_approval.down,
    name: '20261205_133026_growth_band_approval',
  },
  {
    up: migration_20261206_120706_phase1_read_path_indexes.up,
    down: migration_20261206_120706_phase1_read_path_indexes.down,
    name: '20261206_120706_phase1_read_path_indexes',
  },
  {
    up: migration_20261206_120854_phase1_operational_switches.up,
    down: migration_20261206_120854_phase1_operational_switches.down,
    name: '20261206_120854_phase1_operational_switches',
  },
  {
    up: migration_20261206_134409_phase3_registrations_pause.up,
    down: migration_20261206_134409_phase3_registrations_pause.down,
    name: '20261206_134409_phase3_registrations_pause',
  },
  {
    up: migration_20261206_170814_favorites.up,
    down: migration_20261206_170814_favorites.down,
    name: '20261206_170814_favorites',
  },
  {
    up: migration_20261207_160000_profile_photo_alt_without_name.up,
    down: migration_20261207_160000_profile_photo_alt_without_name.down,
    name: '20261207_160000_profile_photo_alt_without_name',
  },
  {
    up: migration_20261207_170000_admin_totp.up,
    down: migration_20261207_170000_admin_totp.down,
    name: '20261207_170000_admin_totp',
  },
  {
    up: migration_20261207_213718_notification_about_users.up,
    down: migration_20261207_213718_notification_about_users.down,
    name: '20261207_213718_notification_about_users',
  },
  {
    up: migration_20261211_150535_package_orders_email_usage.up,
    down: migration_20261211_150535_package_orders_email_usage.down,
    name: '20261211_150535_package_orders_email_usage',
  },
  {
    up: migration_20261212_101707_email_undeliverable.up,
    down: migration_20261212_101707_email_undeliverable.down,
    name: '20261212_101707_email_undeliverable',
  },
  {
    up: migration_20261213_134358_ai_credit.up,
    down: migration_20261213_134358_ai_credit.down,
    name: '20261213_134358_ai_credit',
  },
  {
    up: migration_20261214_090414_shorten_deletion_request_fk.up,
    down: migration_20261214_090414_shorten_deletion_request_fk.down,
    name: '20261214_090414_shorten_deletion_request_fk',
  },
  {
    up: migration_20261230_090141_legal_alignment.up,
    down: migration_20261230_090141_legal_alignment.down,
    name: '20261230_090141_legal_alignment'
  },
];
