import "server-only";
import { DatabaseSync } from "node:sqlite";
import path from "node:path";
import { mkdirSync } from "node:fs";
const storageDir=process.env.OPS_DESK_DATA_DIR||path.join(process.cwd(),"data");
mkdirSync(storageDir,{recursive:true});
const db=new DatabaseSync(path.join(storageDir,"operations-desk.sqlite"));
let initialized=false;
export function initializeDatabase() { if(initialized) return; db.exec(`
 PRAGMA busy_timeout=5000;
 CREATE TABLE IF NOT EXISTS sites (id TEXT PRIMARY KEY,name TEXT NOT NULL,domain TEXT NOT NULL UNIQUE,ga4_property_id TEXT,gsc_site_url TEXT,currency TEXT NOT NULL DEFAULT 'USD',timezone TEXT NOT NULL DEFAULT 'Asia/Shanghai',target_country TEXT NOT NULL DEFAULT '',language TEXT NOT NULL DEFAULT 'en',enabled INTEGER NOT NULL DEFAULT 1,created_at TEXT NOT NULL,updated_at TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS sync_runs (id TEXT PRIMARY KEY,site_id TEXT NOT NULL,source TEXT NOT NULL,status TEXT NOT NULL,started_at TEXT NOT NULL,finished_at TEXT,records_synced INTEGER NOT NULL DEFAULT 0,error_message TEXT,FOREIGN KEY(site_id) REFERENCES sites(id));
 CREATE TABLE IF NOT EXISTS ga_daily_metrics (site_id TEXT NOT NULL,date TEXT NOT NULL,users INTEGER NOT NULL,sessions INTEGER NOT NULL,page_views INTEGER NOT NULL,engagement_rate REAL NOT NULL,conversions INTEGER NOT NULL,PRIMARY KEY(site_id,date));
 CREATE TABLE IF NOT EXISTS ga_page_metrics (site_id TEXT NOT NULL,date TEXT NOT NULL,page_path TEXT NOT NULL,users INTEGER NOT NULL,sessions INTEGER NOT NULL,page_views INTEGER NOT NULL,conversions INTEGER NOT NULL,PRIMARY KEY(site_id,date,page_path));
 CREATE TABLE IF NOT EXISTS ga_channel_metrics (site_id TEXT NOT NULL,date TEXT NOT NULL,channel TEXT NOT NULL,users INTEGER NOT NULL,sessions INTEGER NOT NULL,conversions INTEGER NOT NULL,PRIMARY KEY(site_id,date,channel));
 CREATE TABLE IF NOT EXISTS ga_event_metrics (site_id TEXT NOT NULL,date TEXT NOT NULL,event_name TEXT NOT NULL,event_count INTEGER NOT NULL,users INTEGER NOT NULL,PRIMARY KEY(site_id,date,event_name));
 CREATE TABLE IF NOT EXISTS ga_country_metrics (site_id TEXT NOT NULL,date TEXT NOT NULL,country TEXT NOT NULL,users INTEGER NOT NULL,sessions INTEGER NOT NULL,conversions INTEGER NOT NULL,PRIMARY KEY(site_id,date,country));
 CREATE TABLE IF NOT EXISTS ga_source_metrics (site_id TEXT NOT NULL,date TEXT NOT NULL,source TEXT NOT NULL,medium TEXT NOT NULL,users INTEGER NOT NULL,sessions INTEGER NOT NULL,conversions INTEGER NOT NULL,PRIMARY KEY(site_id,date,source,medium));
 CREATE TABLE IF NOT EXISTS ai_providers (id TEXT PRIMARY KEY,name TEXT NOT NULL,protocol TEXT NOT NULL,endpoint TEXT NOT NULL,api_key TEXT NOT NULL,model TEXT NOT NULL,enabled INTEGER NOT NULL DEFAULT 1,created_at TEXT NOT NULL,updated_at TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS gsc_daily_metrics (site_id TEXT NOT NULL,date TEXT NOT NULL,clicks INTEGER NOT NULL,impressions INTEGER NOT NULL,ctr REAL NOT NULL,average_position REAL NOT NULL,PRIMARY KEY(site_id,date));
 CREATE TABLE IF NOT EXISTS gsc_query_metrics (site_id TEXT NOT NULL,date TEXT NOT NULL,query TEXT NOT NULL,clicks INTEGER NOT NULL,impressions INTEGER NOT NULL,ctr REAL NOT NULL,average_position REAL NOT NULL,PRIMARY KEY(site_id,date,query));
 CREATE TABLE IF NOT EXISTS gsc_page_metrics (site_id TEXT NOT NULL,date TEXT NOT NULL,page_url TEXT NOT NULL,clicks INTEGER NOT NULL,impressions INTEGER NOT NULL,ctr REAL NOT NULL,average_position REAL NOT NULL,PRIMARY KEY(site_id,date,page_url));
 CREATE TABLE IF NOT EXISTS gsc_query_window_metrics (site_id TEXT NOT NULL,snapshot_date TEXT NOT NULL,window_days INTEGER NOT NULL,query TEXT NOT NULL,clicks INTEGER NOT NULL,impressions INTEGER NOT NULL,ctr REAL NOT NULL,average_position REAL NOT NULL,PRIMARY KEY(site_id,snapshot_date,window_days,query));
 CREATE TABLE IF NOT EXISTS gsc_page_window_metrics (site_id TEXT NOT NULL,snapshot_date TEXT NOT NULL,window_days INTEGER NOT NULL,page_url TEXT NOT NULL,clicks INTEGER NOT NULL,impressions INTEGER NOT NULL,ctr REAL NOT NULL,average_position REAL NOT NULL,PRIMARY KEY(site_id,snapshot_date,window_days,page_url));
 CREATE TABLE IF NOT EXISTS gsc_query_page_metrics (site_id TEXT NOT NULL,snapshot_date TEXT NOT NULL,window_days INTEGER NOT NULL,query TEXT NOT NULL,page_url TEXT NOT NULL,clicks INTEGER NOT NULL,impressions INTEGER NOT NULL,ctr REAL NOT NULL,average_position REAL NOT NULL,PRIMARY KEY(site_id,snapshot_date,window_days,query,page_url));
 CREATE TABLE IF NOT EXISTS alerts (id TEXT PRIMARY KEY,site_id TEXT NOT NULL,severity TEXT NOT NULL,message TEXT NOT NULL,created_at TEXT NOT NULL,resolved_at TEXT,FOREIGN KEY(site_id) REFERENCES sites(id));
 `); initialized=true; }
export default db;