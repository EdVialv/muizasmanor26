// Database quality-control checks for the manor/heritage database.
//
// Every check is a single read-only SELECT that returns one row per
// offending record (or per offending pair/group). The runner (runQc.ts)
// wraps each one as `select count(*) from (<sql>) q` for the total and
// `select * from (<sql>) q limit N` for a review sample, inside a
// READ ONLY transaction - so a check can never modify data, even by mistake.
//
// Titles are Latvian because the report is read by the project owner;
// identifiers and comments stay English like the rest of the repository.

import { LATVIA_BBOX } from "../import/rawDatasetTransform";

export type QcSeverity = "error" | "warning" | "info";

export type QcArea = "staging" | "objects" | "hierarchy" | "images" | "related";

export interface QcCheck {
  id: string;
  area: QcArea;
  severity: QcSeverity;
  /** Short Latvian title shown in the report. */
  title: string;
  /** One-sentence Latvian explanation of why this matters / what to do. */
  hint: string;
  sql: string;
}

/** Two objects closer than this are reported as possible duplicates. */
export const NEAR_DUPLICATE_METERS = 20;

const bbox = LATVIA_BBOX;
const outsideLatvia = (lat: string, lon: string) =>
  `(${lat} < ${bbox.minLat} or ${lat} > ${bbox.maxLat} or ${lon} < ${bbox.minLon} or ${lon} > ${bbox.maxLon})`;

/**
 * Accent- and case-insensitive name key, matching the spirit of
 * normalizeNameForMatching() in scripts/import/duplicateCandidates.ts.
 * Plain translate() so the checks need no unaccent extension.
 */
const nameKey = (column: string) =>
  `btrim(regexp_replace(translate(lower(${column}), 'āčēģīķļņōŗšūž', 'acegiklnorsuz'), '[^a-z0-9]+', ' ', 'g'))`;

const blank = (column: string) => `(${column} is null or btrim(${column}) = '')`;

export const QC_CHECKS: QcCheck[] = [
  // -------------------------------------------------------------------------
  // Staging (import candidates)
  // -------------------------------------------------------------------------
  {
    id: "staging_missing_coordinates",
    area: "staging",
    severity: "warning",
    title: "Kandidāti bez koordinātām",
    hint: "Šie ieraksti nevar tikt publicēti, kamēr nav atrastas koordinātas.",
    sql: `select source_system, external_source_id, status, name_lv
            from staging_heritage_objects
           where status <> 'archived_out_of_scope' and (latitude is null or longitude is null)`,
  },
  {
    id: "staging_outside_latvia",
    area: "staging",
    severity: "warning",
    title: "Kandidātu koordinātas ārpus Latvijas",
    hint: "Visticamāk samainīts platums/garums vai kļūda avotā.",
    sql: `select source_system, external_source_id, name_lv, latitude, longitude
            from staging_heritage_objects
           where latitude is not null and longitude is not null
             and ${outsideLatvia("latitude", "longitude")}`,
  },
  {
    id: "staging_duplicate_slug",
    area: "staging",
    severity: "error",
    title: "Dublēti slug starp kandidātiem",
    hint: "Promocija otrajam ierakstam neizdosies uz heritage_objects_slug_unique.",
    sql: `select slug, count(*) as rows, string_agg(external_source_id, ', ' order by external_source_id) as external_ids
            from staging_heritage_objects
           where slug is not null and status <> 'archived_out_of_scope'
           group by slug having count(*) > 1`,
  },
  {
    id: "staging_orphan_parent",
    area: "staging",
    severity: "error",
    title: "Kandidāts norāda uz neeksistējošu vecāku",
    hint: "parent_external_source_id nav atrodams tajā pašā source_system; bērnu nevarēs promotēt.",
    sql: `select c.source_system, c.external_source_id, c.parent_external_source_id
            from staging_heritage_objects c
           where c.parent_external_source_id is not null
             and not exists (
               select 1 from staging_heritage_objects p
                where p.source_system = c.source_system
                  and p.external_source_id = c.parent_external_source_id)`,
  },
  {
    id: "staging_imported_without_object",
    area: "staging",
    severity: "error",
    title: "Statuss imported, bet objekts nav piesaistīts",
    hint: "imported_object_id ir tukšs (objekts izdzēsts vai promocija pārtraukta).",
    sql: `select source_system, external_source_id, name_lv
            from staging_heritage_objects
           where status = 'imported' and imported_object_id is null`,
  },
  {
    id: "staging_needs_review_reasons",
    area: "staging",
    severity: "info",
    title: "needs_review iemeslu sadalījums",
    hint: "Redakcionālās pārskatīšanas rinda, sagrupēta pēc iemesla.",
    sql: `select coalesce(status_reason, '(bez iemesla)') as status_reason, count(*) as rows
            from staging_heritage_objects
           where status = 'needs_review'
           group by 1`,
  },

  // -------------------------------------------------------------------------
  // Canonical heritage objects
  // -------------------------------------------------------------------------
  {
    id: "objects_outside_latvia",
    area: "objects",
    severity: "error",
    title: "Objekta koordinātas ārpus Latvijas",
    hint: "Kartē objekts parādīsies nepareizā vietā.",
    sql: `select slug, name_lv, latitude, longitude
            from heritage_objects
           where ${outsideLatvia("latitude", "longitude")}`,
  },
  {
    id: "objects_low_precision_coordinates",
    area: "objects",
    severity: "warning",
    title: "Zemas precizitātes koordinātas (≤ 2 zīmes aiz komata)",
    hint: "~1 km precizitāte; iespējams, norādīts pagasta centrs, nevis muiža.",
    sql: `select slug, name_lv, latitude, longitude
            from heritage_objects
           where scale(latitude) <= 2 or scale(longitude) <= 2`,
  },
  {
    id: "objects_shared_coordinates",
    area: "objects",
    severity: "warning",
    title: "Vairākiem objektiem identiskas koordinātas",
    hint: "Bieži nozīmē kopētas koordinātas vai dublikātu; vecāka un bērna sakritība arī der pārbaudīt.",
    sql: `select latitude, longitude, count(*) as objects, string_agg(slug, ', ' order by slug) as slugs
            from heritage_objects
           group by latitude, longitude having count(*) > 1`,
  },
  {
    id: "objects_near_duplicates",
    area: "objects",
    severity: "warning",
    title: `Iespējami dublikāti: līdzīgs nosaukums ≤ ${NEAR_DUPLICATE_METERS} m attālumā`,
    hint: "Divi objekti gandrīz vienā punktā ar līdzīgu nosaukumu, kas nav vecāks/bērns.",
    sql: `select a.slug as slug_a, b.slug as slug_b, a.name_lv as name_a, b.name_lv as name_b,
                 round(extensions.st_distance(a.location, b.location)::numeric, 1) as meters
            from heritage_objects a
            join heritage_objects b
              on a.id < b.id
             and extensions.st_dwithin(a.location, b.location, ${NEAR_DUPLICATE_METERS})
           where a.parent_object_id is distinct from b.id
             and b.parent_object_id is distinct from a.id
             and (${nameKey("a.name_lv")} = ${nameKey("b.name_lv")}
                  or position(${nameKey("a.name_lv")} in ${nameKey("b.name_lv")}) > 0
                  or position(${nameKey("b.name_lv")} in ${nameKey("a.name_lv")}) > 0)`,
  },
  {
    id: "objects_same_name_municipality",
    area: "objects",
    severity: "warning",
    title: "Vienāds nosaukums vienā novadā",
    hint: "Var būt dublikāts vai divi dažādi objekti, kuriem jāprecizē nosaukums.",
    sql: `select ${nameKey("name_lv")} as name_key, municipality, count(*) as objects,
                 string_agg(slug, ', ' order by slug) as slugs
            from heritage_objects
           group by 1, municipality having count(*) > 1`,
  },
  {
    id: "objects_blank_required_text",
    area: "objects",
    severity: "error",
    title: "Tukši obligātie teksta lauki",
    hint: "NOT NULL ļauj tukšu virkni; nosaukumam, aprakstam, novadam un avotam jābūt aizpildītiem.",
    sql: `select slug, name_lv,
                 array_remove(array[
                   case when ${blank("name_lv")} then 'name_lv' end,
                   case when ${blank("summary_lv")} then 'summary_lv' end,
                   case when ${blank("municipality")} then 'municipality' end,
                   case when ${blank("source_url")} then 'source_url' end
                 ], null) as blank_fields
            from heritage_objects
           where ${blank("name_lv")} or ${blank("summary_lv")} or ${blank("municipality")} or ${blank("source_url")}`,
  },
  {
    id: "objects_short_summary",
    area: "objects",
    severity: "info",
    title: "Ļoti īss apraksts (< 80 zīmes)",
    hint: "Kandidāti satura papildināšanai.",
    sql: `select slug, name_lv, length(summary_lv) as chars
            from heritage_objects
           where length(btrim(summary_lv)) between 1 and 79`,
  },
  {
    id: "objects_invalid_source_url",
    area: "objects",
    severity: "error",
    title: "Nederīga avota saite",
    hint: "source_url jāsākas ar http:// vai https://.",
    sql: `select slug, name_lv, source_url
            from heritage_objects
           where source_url !~* '^https?://[^\\s/]+\\.[^\\s]+$'`,
  },
  {
    id: "objects_invalid_slug",
    area: "objects",
    severity: "error",
    title: "Nederīgs slug formāts",
    hint: "Slug drīkst saturēt tikai a-z, 0-9 un defises (tāpat kā slugify()).",
    sql: `select slug, name_lv from heritage_objects where slug !~ '^[a-z0-9]+(-[a-z0-9]+)*$'`,
  },
  {
    id: "objects_future_dates",
    area: "objects",
    severity: "error",
    title: "Pārbaudes datums nākotnē",
    hint: "last_verified_at / ownership_verified_at / access_verified_at nevar būt nākotnē.",
    sql: `select slug, last_verified_at, ownership_verified_at, access_verified_at
            from heritage_objects
           where last_verified_at > now() + interval '1 day'
              or ownership_verified_at > current_date
              or access_verified_at > current_date`,
  },
  {
    id: "objects_stale_verification",
    area: "objects",
    severity: "info",
    title: "Publicēti objekti, kas nav pārbaudīti > 2 gadus",
    hint: "Ieteicams pārbaudīt aktualitāti.",
    sql: `select slug, name_lv, last_verified_at
            from heritage_objects
           where status = 'published' and last_verified_at < now() - interval '2 years'`,
  },
  {
    id: "objects_published_without_image",
    area: "objects",
    severity: "warning",
    title: "Publicēts objekts bez publiski redzama attēla",
    hint: "Nav neviena attēla ar rights_status ≠ not_cleared.",
    sql: `select o.slug, o.name_lv
            from heritage_objects o
           where o.status = 'published'
             and not exists (select 1 from object_images i
                              where i.object_id = o.id and i.rights_status <> 'not_cleared')`,
  },
  {
    id: "objects_missing_staging_link",
    area: "objects",
    severity: "info",
    title: "Objekti bez atbilstošas staging rindas",
    hint: "Izveidoti ārpus importētāja (manuāli) - nav sasaistes ar avota ierakstu.",
    sql: `select o.source_system, o.external_source_id, o.slug
            from heritage_objects o
           where not exists (select 1 from staging_heritage_objects s
                              where s.source_system = o.source_system
                                and s.external_source_id = o.external_source_id)`,
  },
  {
    id: "objects_staging_drift",
    area: "objects",
    severity: "info",
    title: "Objekts atšķiras no staging (avota) versijas",
    hint: "Redaktors laboja objektu vai avots mainījies pēc importa - pārskatīt, kura versija ir pareiza.",
    sql: `select o.slug,
                 array_remove(array[
                   case when o.name_lv is distinct from s.name_lv then 'name_lv' end,
                   case when o.municipality is distinct from s.municipality then 'municipality' end,
                   case when o.latitude is distinct from s.latitude or o.longitude is distinct from s.longitude then 'coordinates' end,
                   case when o.object_type is distinct from s.object_type then 'object_type' end
                 ], null) as differing_fields
            from heritage_objects o
            join staging_heritage_objects s on s.imported_object_id = o.id
           where o.name_lv is distinct from s.name_lv
              or o.municipality is distinct from s.municipality
              or o.latitude is distinct from s.latitude
              or o.longitude is distinct from s.longitude
              or o.object_type is distinct from s.object_type`,
  },

  // -------------------------------------------------------------------------
  // Hierarchy
  // -------------------------------------------------------------------------
  {
    id: "hierarchy_parent_far_away",
    area: "hierarchy",
    severity: "warning",
    title: "Bērnobjekts > 5 km no vecāka",
    hint: "Muižas ēkas parasti atrodas tuvu muižai; iespējami nepareiza sasaiste vai koordinātas.",
    sql: `select c.slug as child, p.slug as parent,
                 round((extensions.st_distance(c.location, p.location) / 1000)::numeric, 2) as km
            from heritage_objects c
            join heritage_objects p on p.id = c.parent_object_id
           where not extensions.st_dwithin(c.location, p.location, 5000)`,
  },
  {
    id: "hierarchy_unpublished_parent",
    area: "hierarchy",
    severity: "warning",
    title: "Publicēts bērns ar nepublicētu vecāku",
    hint: "Objekta lapā vecāka saite nebūs redzama publiski.",
    sql: `select c.slug as child, p.slug as parent, p.status as parent_status
            from heritage_objects c
            join heritage_objects p on p.id = c.parent_object_id
           where c.status = 'published' and p.status <> 'published'`,
  },
  {
    id: "hierarchy_parent_type",
    area: "hierarchy",
    severity: "info",
    title: "Vecāks nav muiža vai pils",
    hint: "Parasti vecāks ir manor_estate / manor_house / palace_or_castle.",
    sql: `select c.slug as child, p.slug as parent, p.object_type as parent_type
            from heritage_objects c
            join heritage_objects p on p.id = c.parent_object_id
           where p.object_type not in ('manor_estate', 'manor_house', 'palace_or_castle')`,
  },

  // -------------------------------------------------------------------------
  // Images
  // -------------------------------------------------------------------------
  {
    id: "images_no_primary",
    area: "images",
    severity: "warning",
    title: "Objektam ir attēli, bet neviens nav galvenais",
    hint: "Kartītēs un sarakstā nebūs priekšskatījuma attēla.",
    sql: `select o.slug, count(*) as images
            from object_images i
            join heritage_objects o on o.id = i.object_id
           group by o.slug, o.id
          having not bool_or(i.is_primary)`,
  },
  {
    id: "images_primary_not_cleared",
    area: "images",
    severity: "warning",
    title: "Galvenais attēls ir not_cleared",
    hint: "Publiski tas netiks rādīts; izvēlēties citu galveno attēlu.",
    sql: `select o.slug, i.source_image_url
            from object_images i
            join heritage_objects o on o.id = i.object_id
           where i.is_primary and i.rights_status = 'not_cleared'`,
  },
  {
    id: "images_missing_alt_text",
    area: "images",
    severity: "warning",
    title: "Attēli bez alt teksta",
    hint: "Nepieciešams piekļūstamībai (WCAG).",
    sql: `select o.slug, i.source_image_url
            from object_images i
            join heritage_objects o on o.id = i.object_id
           where ${blank("i.alt_text_lv")}`,
  },
  {
    id: "images_same_url_multiple_objects",
    area: "images",
    severity: "warning",
    title: "Viens attēls piesaistīts vairākiem objektiem",
    hint: "Iespējams dublikāts vai nepareiza piesaiste.",
    sql: `select i.source_image_url, count(distinct i.object_id) as objects,
                 string_agg(distinct o.slug, ', ') as slugs
            from object_images i
            join heritage_objects o on o.id = i.object_id
           group by i.source_image_url having count(distinct i.object_id) > 1`,
  },
  {
    id: "images_duplicate_within_object",
    area: "images",
    severity: "warning",
    title: "Viens attēls vienam objektam pievienots atkārtoti",
    hint: "Atšķirīgs external_image_id, bet tā pati saite.",
    sql: `select o.slug, i.source_image_url, count(*) as copies
            from object_images i
            join heritage_objects o on o.id = i.object_id
           group by o.slug, i.source_image_url having count(*) > 1`,
  },
  {
    id: "images_rights_pending",
    area: "images",
    severity: "info",
    title: "Attēli ar nepārbaudītām tiesībām",
    hint: "rights_status = attribution_required_pending_review.",
    sql: `select o.slug, count(*) as images
            from object_images i
            join heritage_objects o on o.id = i.object_id
           where i.rights_status = 'attribution_required_pending_review'
           group by o.slug`,
  },

  // -------------------------------------------------------------------------
  // Related tables
  // -------------------------------------------------------------------------
  {
    id: "contacts_invalid_value",
    area: "related",
    severity: "warning",
    title: "Nederīgs kontakta formāts",
    hint: "E-pastam jāsatur @, mājaslapai jāsākas ar http(s)://, tālrunim jābūt ciparos.",
    sql: `select o.slug, c.contact_type, c.contact_value
            from object_contacts c
            join heritage_objects o on o.id = c.object_id
           where (c.contact_type = 'email' and c.contact_value !~ '^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$')
              or (c.contact_type in ('website', 'booking') and c.contact_value !~* '^https?://')
              or (c.contact_type = 'phone' and regexp_replace(c.contact_value, '[\\s()+-]', '', 'g') !~ '^[0-9]{7,15}$')`,
  },
  {
    id: "contacts_public_without_legal_basis",
    area: "related",
    severity: "warning",
    title: "Publisks e-pasts/tālrunis bez juridiskā pamata piezīmes",
    hint: "DATA_MODEL.md: personas datiem jābūt dokumentētam juridiskajam pamatam.",
    sql: `select o.slug, c.contact_type, c.label
            from object_contacts c
            join heritage_objects o on o.id = c.object_id
           where c.visibility = 'public' and c.contact_type in ('email', 'phone')
             and ${blank("c.legal_basis_note")}`,
  },
  {
    id: "contacts_multiple_primary",
    area: "related",
    severity: "warning",
    title: "Vairāki galvenie kontakti vienam tipam",
    hint: "is_primary jābūt ne vairāk kā vienam katram objekta + kontakta tipam.",
    sql: `select o.slug, c.contact_type, count(*) as primaries
            from object_contacts c
            join heritage_objects o on o.id = c.object_id
           where c.is_primary
           group by o.slug, c.contact_type having count(*) > 1`,
  },
  {
    id: "families_implausible_years",
    area: "related",
    severity: "warning",
    title: "Neticami dzimtu īpašumtiesību gadi",
    hint: "Gadiem jābūt starp 1200 un šo gadu.",
    sql: `select o.slug, f.family_name, f.start_year_approx, f.end_year_approx
            from object_historical_owner_families f
            join heritage_objects o on o.id = f.object_id
           where f.start_year_approx not between 1200 and extract(year from now())::int
              or f.end_year_approx not between 1200 and extract(year from now())::int`,
  },
];

export function checkById(id: string): QcCheck | undefined {
  return QC_CHECKS.find((check) => check.id === id);
}
