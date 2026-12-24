/**
 * The evidence a SOC 2 Type 1 report is written from: which Trust Services Criteria each collected query and each compliance control speaks to. A report itself is not built here; the point is that the facts are collected on the device, kept, and can be asked for.
 *
 * @module
 */

/** The Trust Services Criteria (2017, revised points of focus 2022) each osquery pack query is evidence for. */
export const queryCriteria: Readonly<Record<string, readonly string[]>> = {
  accounts: ["CC6.1"], ssh_keys: ["CC6.1", "CC6.2"], sudoers: ["CC6.1", "CC6.3"], kernel_modules: ["CC6.8"], packages: ["CC7.1", "CC8.1"],
  listening_ports: ["CC6.6"], os_version: ["CC7.1"], patch_level: ["CC7.1", "CC8.1"], mounts: ["CC6.7", "A1.2"], system_info: ["CC6.1", "A1.1"],
  logged_in_users: ["CC6.3", "CC7.2"], platform_info: ["CC7.1"],
  interactive_users: ["CC6.1"], admin_group_members: ["CC6.2", "CC6.3"], password_aging: ["CC6.1"], login_history: ["CC6.3", "CC7.2"],
  kernel_hardening: ["CC7.1"], firewall_rules: ["CC6.6"], network_interfaces: ["CC6.6"], disk_encryption: ["CC6.7", "C1.1"], startup_items: ["CC6.8"],
  scheduled_jobs: ["CC6.8"], enabled_services: ["CC7.1"], kernel_info: ["CC7.1"], secure_boot: ["CC6.8"], osquery_scheduled: ["CC7.2"],
  osquery_agent: ["CC7.2"], block_device_layout: ["CC6.7", "C1.1"], sshd_effective_config: ["CC6.1", "CC6.6"], machine_facts: ["CC6.1", "A1.1"], patch_automation: ["CC7.1", "CC8.1"], uptime: ["A1.2"], memory: ["A1.1"], block_devices: ["A1.2"],
};

/** Queries whose rows are for the elevated role only, because the table they read is (passo rules, password ageing): they are kept in the restricted table. */
export const restrictedQueries: ReadonlySet<string> = new Set(["password_aging"]);

/** NIST SP 800-53 families to the criteria they most directly evidence; used for the controls of the compliance baseline. */
const familyCriteria: Readonly<Record<string, readonly string[]>> = {
  AC: ["CC6.1", "CC6.3"], IA: ["CC6.1", "CC6.2"], AU: ["CC7.2"], CM: ["CC7.1", "CC8.1"], SI: ["CC7.1", "CC6.8"], SC: ["CC6.6", "CC6.7"], CP: ["A1.2"],
  CA: ["CC4.1"], RA: ["CC3.2"], SA: ["CC8.1"], PE: ["CC6.4"], MP: ["CC6.7"],
};

/** The criteria a control speaks to, from the NIST control ids it names, in a stable order without repeats. */
export const criteriaOfControl = (nist: readonly string[]): readonly string[] => [...new Set(nist.flatMap((id) => familyCriteria[id.split("-")[0] ?? ""] ?? []))].sort();
export const criteriaOfQuery = (name: string): readonly string[] => queryCriteria[name] ?? [];
