import "server-only";
import { DatabaseSync } from "node:sqlite";
import path from "node:path";
import { mkdirSync } from "node:fs";
const storageDir=process.env.OPS_DESK_DATA_DIR||path.join(process.cwd(),"data");
mkdirSync(storageDir,{recursive:true});
const db=new DatabaseSync(path.join(storageDir,"operations-desk.sqlite"));
let initialized=false;
/** 给已存在的表补列。SQLite 没有 ADD COLUMN IF NOT EXISTS，只能先查再加。 */
function addColumn(table: string, column: string, definition: string) {
  const columns = db.prepare("PRAGMA table_info(" + table + ")").all() as Array<{ name: string }>;
  if (columns.some((row) => String(row.name) === column)) return;
  db.exec("ALTER TABLE " + table + " ADD COLUMN " + column + " " + definition);
}

export function initializeDatabase() { if(initialized) return; db.exec(`
 PRAGMA busy_timeout=5000;
 CREATE TABLE IF NOT EXISTS sites (id TEXT PRIMARY KEY,name TEXT NOT NULL,domain TEXT NOT NULL UNIQUE,ga4_property_id TEXT,gsc_site_url TEXT,currency TEXT NOT NULL DEFAULT 'USD',timezone TEXT NOT NULL DEFAULT 'Asia/Shanghai',target_country TEXT NOT NULL DEFAULT '',language TEXT NOT NULL DEFAULT 'en',enabled INTEGER NOT NULL DEFAULT 1,created_at TEXT NOT NULL,updated_at TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS sync_runs (id TEXT PRIMARY KEY,site_id TEXT NOT NULL,source TEXT NOT NULL,status TEXT NOT NULL,started_at TEXT NOT NULL,finished_at TEXT,records_synced INTEGER NOT NULL DEFAULT 0,error_message TEXT,FOREIGN KEY(site_id) REFERENCES sites(id));
 CREATE TABLE IF NOT EXISTS ga_daily_metrics (site_id TEXT NOT NULL,date TEXT NOT NULL,users INTEGER NOT NULL,sessions INTEGER NOT NULL,page_views INTEGER NOT NULL,engagement_rate REAL NOT NULL,conversions INTEGER NOT NULL,PRIMARY KEY(site_id,date));
 CREATE TABLE IF NOT EXISTS ga_page_metrics (site_id TEXT NOT NULL,date TEXT NOT NULL,page_path TEXT NOT NULL,users INTEGER NOT NULL,sessions INTEGER NOT NULL,page_views INTEGER NOT NULL,conversions INTEGER NOT NULL,PRIMARY KEY(site_id,date,page_path));
 CREATE TABLE IF NOT EXISTS ga_channel_metrics (site_id TEXT NOT NULL,date TEXT NOT NULL,channel TEXT NOT NULL,users INTEGER NOT NULL,sessions INTEGER NOT NULL,conversions INTEGER NOT NULL,PRIMARY KEY(site_id,date,channel));
 CREATE TABLE IF NOT EXISTS ga_event_metrics (site_id TEXT NOT NULL,date TEXT NOT NULL,event_name TEXT NOT NULL,event_count INTEGER NOT NULL,users INTEGER NOT NULL,PRIMARY KEY(site_id,date,event_name));
 CREATE TABLE IF NOT EXISTS ga_country_metrics (site_id TEXT NOT NULL,date TEXT NOT NULL,country TEXT NOT NULL,users INTEGER NOT NULL,sessions INTEGER NOT NULL,conversions INTEGER NOT NULL,PRIMARY KEY(site_id,date,country));
 CREATE TABLE IF NOT EXISTS ga_device_metrics (site_id TEXT NOT NULL,date TEXT NOT NULL,device TEXT NOT NULL,users INTEGER NOT NULL,sessions INTEGER NOT NULL,conversions INTEGER NOT NULL,PRIMARY KEY(site_id,date,device));
 CREATE TABLE IF NOT EXISTS ga_outbound_clicks (site_id TEXT NOT NULL,date TEXT NOT NULL,link_domain TEXT NOT NULL,channel TEXT NOT NULL,events INTEGER NOT NULL,users INTEGER NOT NULL,PRIMARY KEY(site_id,date,link_domain,channel));
 CREATE TABLE IF NOT EXISTS ga_source_metrics (site_id TEXT NOT NULL,date TEXT NOT NULL,source TEXT NOT NULL,medium TEXT NOT NULL,users INTEGER NOT NULL,sessions INTEGER NOT NULL,conversions INTEGER NOT NULL,PRIMARY KEY(site_id,date,source,medium));
 CREATE TABLE IF NOT EXISTS ai_providers (id TEXT PRIMARY KEY,name TEXT NOT NULL,protocol TEXT NOT NULL,endpoint TEXT NOT NULL,api_key TEXT NOT NULL,model TEXT NOT NULL,enabled INTEGER NOT NULL DEFAULT 1,created_at TEXT NOT NULL,updated_at TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS gsc_daily_metrics (site_id TEXT NOT NULL,date TEXT NOT NULL,clicks INTEGER NOT NULL,impressions INTEGER NOT NULL,ctr REAL NOT NULL,average_position REAL NOT NULL,PRIMARY KEY(site_id,date));
 CREATE TABLE IF NOT EXISTS gsc_query_metrics (site_id TEXT NOT NULL,date TEXT NOT NULL,query TEXT NOT NULL,clicks INTEGER NOT NULL,impressions INTEGER NOT NULL,ctr REAL NOT NULL,average_position REAL NOT NULL,PRIMARY KEY(site_id,date,query));
 CREATE TABLE IF NOT EXISTS gsc_page_metrics (site_id TEXT NOT NULL,date TEXT NOT NULL,page_url TEXT NOT NULL,clicks INTEGER NOT NULL,impressions INTEGER NOT NULL,ctr REAL NOT NULL,average_position REAL NOT NULL,PRIMARY KEY(site_id,date,page_url));
 CREATE TABLE IF NOT EXISTS gsc_query_window_metrics (site_id TEXT NOT NULL,snapshot_date TEXT NOT NULL,window_days INTEGER NOT NULL,query TEXT NOT NULL,clicks INTEGER NOT NULL,impressions INTEGER NOT NULL,ctr REAL NOT NULL,average_position REAL NOT NULL,PRIMARY KEY(site_id,snapshot_date,window_days,query));
 CREATE TABLE IF NOT EXISTS gsc_page_window_metrics (site_id TEXT NOT NULL,snapshot_date TEXT NOT NULL,window_days INTEGER NOT NULL,page_url TEXT NOT NULL,clicks INTEGER NOT NULL,impressions INTEGER NOT NULL,ctr REAL NOT NULL,average_position REAL NOT NULL,PRIMARY KEY(site_id,snapshot_date,window_days,page_url));
 CREATE TABLE IF NOT EXISTS gsc_query_page_metrics (site_id TEXT NOT NULL,snapshot_date TEXT NOT NULL,window_days INTEGER NOT NULL,query TEXT NOT NULL,page_url TEXT NOT NULL,clicks INTEGER NOT NULL,impressions INTEGER NOT NULL,ctr REAL NOT NULL,average_position REAL NOT NULL,PRIMARY KEY(site_id,snapshot_date,window_days,query,page_url));
 CREATE TABLE IF NOT EXISTS url_inspections (site_id TEXT NOT NULL,url TEXT NOT NULL,verdict TEXT NOT NULL,coverage_state TEXT NOT NULL,robots_txt_state TEXT NOT NULL,indexing_state TEXT NOT NULL,last_crawl_time TEXT,google_canonical TEXT,checked_at TEXT NOT NULL,PRIMARY KEY(site_id,url));
 CREATE TABLE IF NOT EXISTS sitemap_status (site_id TEXT NOT NULL,path TEXT NOT NULL,submitted INTEGER NOT NULL,last_downloaded TEXT,checked_at TEXT NOT NULL,PRIMARY KEY(site_id,path));
 CREATE TABLE IF NOT EXISTS keyword_catalog (id TEXT PRIMARY KEY,site_id TEXT NOT NULL,keyword TEXT NOT NULL,sources TEXT NOT NULL,intent TEXT,target_country TEXT,target_page TEXT,product_line TEXT,content_status TEXT,manual_status INTEGER NOT NULL DEFAULT 0,notes TEXT,created_at TEXT NOT NULL,updated_at TEXT NOT NULL,UNIQUE(site_id,keyword),FOREIGN KEY(site_id) REFERENCES sites(id));
 CREATE INDEX IF NOT EXISTS idx_keyword_catalog_site ON keyword_catalog(site_id);
 CREATE TABLE IF NOT EXISTS keyword_trend_metrics (site_id TEXT NOT NULL,keyword TEXT NOT NULL,source TEXT NOT NULL,country TEXT NOT NULL,period TEXT NOT NULL,monthly_searches INTEGER,competition TEXT,cpc_low REAL,cpc_high REAL,interest REAL,data_state TEXT NOT NULL,captured_at TEXT NOT NULL,PRIMARY KEY(site_id,keyword,source,country,period));
 CREATE TABLE IF NOT EXISTS leads (id TEXT PRIMARY KEY,site_id TEXT NOT NULL,external_id TEXT NOT NULL,source_system TEXT NOT NULL,created_at TEXT NOT NULL,name TEXT,email TEXT,company TEXT,phone TEXT,country TEXT,message TEXT,landing_page TEXT,referrer TEXT,utm_source TEXT,utm_medium TEXT,utm_campaign TEXT,utm_term TEXT,utm_content TEXT,channel TEXT NOT NULL,keyword TEXT,product_line TEXT,owner TEXT,stage TEXT NOT NULL,qualified INTEGER NOT NULL DEFAULT 0,estimated_amount REAL,currency TEXT NOT NULL DEFAULT 'USD',first_response_at TEXT,reacho_prospect_id INTEGER,raw_json TEXT,imported_at TEXT NOT NULL,updated_at TEXT NOT NULL,UNIQUE(site_id,external_id),FOREIGN KEY(site_id) REFERENCES sites(id));
 CREATE INDEX IF NOT EXISTS idx_leads_site_created ON leads(site_id,created_at);
 CREATE INDEX IF NOT EXISTS idx_leads_email ON leads(email);
 CREATE TABLE IF NOT EXISTS lead_stage_events (id TEXT PRIMARY KEY,lead_id TEXT NOT NULL,from_stage TEXT,to_stage TEXT NOT NULL,occurred_at TEXT NOT NULL,source TEXT NOT NULL,note TEXT,FOREIGN KEY(lead_id) REFERENCES leads(id));
 CREATE INDEX IF NOT EXISTS idx_stage_events_lead ON lead_stage_events(lead_id,occurred_at);
 CREATE TABLE IF NOT EXISTS orders (id TEXT PRIMARY KEY,site_id TEXT NOT NULL,lead_id TEXT,external_id TEXT NOT NULL,order_no TEXT,customer_name TEXT,customer_email TEXT,amount REAL NOT NULL DEFAULT 0,currency TEXT NOT NULL DEFAULT 'USD',status TEXT NOT NULL,ordered_at TEXT NOT NULL,source_system TEXT NOT NULL,raw_json TEXT,imported_at TEXT NOT NULL,updated_at TEXT NOT NULL,UNIQUE(site_id,external_id),FOREIGN KEY(site_id) REFERENCES sites(id));
 CREATE INDEX IF NOT EXISTS idx_orders_site_date ON orders(site_id,ordered_at);
 CREATE TABLE IF NOT EXISTS data_import_runs (id TEXT PRIMARY KEY,site_id TEXT NOT NULL,kind TEXT NOT NULL,status TEXT NOT NULL,label TEXT,started_at TEXT NOT NULL,finished_at TEXT,total_rows INTEGER NOT NULL DEFAULT 0,created_rows INTEGER NOT NULL DEFAULT 0,updated_rows INTEGER NOT NULL DEFAULT 0,failed_rows INTEGER NOT NULL DEFAULT 0,error_report TEXT,FOREIGN KEY(site_id) REFERENCES sites(id));
 CREATE TABLE IF NOT EXISTS alert_notifications (key TEXT PRIMARY KEY,channel TEXT NOT NULL,last_sent_at TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS alerts (id TEXT PRIMARY KEY,site_id TEXT NOT NULL,severity TEXT NOT NULL,message TEXT NOT NULL,created_at TEXT NOT NULL,resolved_at TEXT,FOREIGN KEY(site_id) REFERENCES sites(id));
 `);
 // 首次响应目标时长（小时）。超过它的询盘会进告警和周报待办。
 addColumn("sites", "response_sla_hours", "INTEGER NOT NULL DEFAULT 24");
 // 大洲跟着国家一起存，让目标市场能按「欧洲」这种区域设置。
 // GA4 Data API 只有 continent，没有 subContinent —— 次区域靠国家清单展开。
 addColumn("ga_country_metrics", "continent", "TEXT");
 // 「回过了」和「什么时候回的」是两件事：从 CRM 同步来的线索能确定前者、拿不到后者。
 // 只有 first_response_at 的话，要么误报超时未响应，要么被迫编一个时间。
 addColumn("leads", "responded", "INTEGER NOT NULL DEFAULT 0");
 initialized=true; }
export default db;