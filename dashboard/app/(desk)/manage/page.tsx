"use client";
/**
 * 站点管理。「站点配置」以前是个假标签(点配置按钮时把 active 设成 "站点配置"
 * 这个字符串),现在它就是本页的一个子视图 —— 正在编辑某个站时显示编辑器,
 * 否则显示站点列表。URL 仍然是 /manage,后退键的行为跟你预期的一致。
 */
import { ManageSection } from "@/app/components/sections/manage-section";
import { SiteEditor } from "@/app/components/site-editor";
import { useDesk } from "@/app/components/desk-shell";

export default function ManagePage() {
  const {
    snapshot,
    t,
    language,
    syncing,
    sync,
    configure,
    addSite,
    editingSite,
    closeEditor,
    onSiteSaved,
    onSiteDeleted,
  } = useDesk();

  if (editingSite) {
    return (
      <SiteEditor
        site={editingSite}
        language={language}
        onSaved={onSiteSaved}
        onDeleted={onSiteDeleted}
        onClose={closeEditor}
      />
    );
  }

  return (
    <ManageSection
      snapshot={snapshot}
      t={t}
      language={language}
      syncing={syncing}
      onSync={sync}
      onConfigure={configure}
      onAdd={addSite}
    />
  );
}
