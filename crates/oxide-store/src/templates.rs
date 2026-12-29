//! Project templates: what a new project starts with (instructions, permissions and files).
//!
//! A template is a row of `projects` with the kind `template`. So everything that edits a
//! project's instructions, files and permissions edits a template's too, and everything that
//! lists the user's projects or their chats leaves templates out (it asks for the kind `user`).
//! A project made from a template is a copy: later changes to either don't reach the other.

use oxide_core::{
    KnowledgeChange, KnowledgeKind, NewProject, Project, ProjectTemplate, SaveTemplate,
    TemplateChanges, TemplateFile,
};
use sqlx::SqliteConnection;

use crate::knowledge::{NewKnowledgeFile, checked, insert};
use crate::projects::{COLUMNS, ProjectRow, clean_name};
use crate::{Result, Store, StoreError, new_id, now_ms};

const TEMPLATE: &str = "template";
const NO_TEMPLATE: StoreError = StoreError::NotFound { what: "template" };

/// A file as it is copied: with its text.
#[derive(sqlx::FromRow)]
struct CopyRow {
    id: String,
    name: String,
    kind: String,
    media_type: String,
    pages: Option<i64>,
    note: Option<String>,
    always: bool,
    text: String,
}

impl CopyRow {
    fn is_note(&self) -> bool {
        self.kind == KnowledgeKind::Note.as_str()
    }

    /// The same file in another project: the name and whether it is a note (a note has a title,
    /// not a path).
    fn same_file(&self, other: &CopyRow) -> bool {
        self.name == other.name && self.is_note() == other.is_note()
    }

    fn change_from(&self, old: Option<&CopyRow>) -> KnowledgeChange {
        match old {
            None => KnowledgeChange::Added,
            Some(o) if o.text == self.text => KnowledgeChange::Unchanged,
            Some(_) => KnowledgeChange::Updated,
        }
    }
}

async fn files_of(tx: &mut SqliteConnection, project_id: &str) -> Result<Vec<CopyRow>> {
    Ok(sqlx::query_as(
        "SELECT id, name, kind, media_type, pages, note, always, text FROM project_files
         WHERE project_id = ? ORDER BY created_at, id",
    )
    .bind(project_id)
    .fetch_all(&mut *tx)
    .await?)
}

/// Pairs each file with the one it stands for among `old` (each of those only once).
fn pair<'a>(files: &'a [CopyRow], old: &'a [CopyRow]) -> Vec<(&'a CopyRow, Option<&'a CopyRow>)> {
    let mut left: Vec<&CopyRow> = old.iter().collect();
    files
        .iter()
        .map(|f| {
            let at = left.iter().position(|o| f.same_file(o));
            (f, at.map(|i| left.remove(i)))
        })
        .collect()
}

/// Copies a file's text into a project and indexes it there.
async fn copy_file(tx: &mut SqliteConnection, file: &CopyRow, to: &str) -> Result<()> {
    let (mut record, text) = checked(
        to,
        NewKnowledgeFile {
            name: file.name.clone(),
            kind: KnowledgeKind::parse(&file.kind),
            media_type: file.media_type.clone(),
            pages: file.pages.and_then(|p| u32::try_from(p).ok()),
            note: file.note.clone(),
            text: file.text.clone(),
        },
    )?;
    record.always = file.always;
    insert(tx, &record, &text).await
}

/// A project's capability levels and tool grants, in a fixed order.
async fn permissions_of(tx: &mut SqliteConnection, project_id: &str) -> Result<Vec<[String; 2]>> {
    let rows: Vec<(String, String)> = sqlx::query_as(
        "SELECT 'level:' || capability, level FROM project_capabilities WHERE project_id = ?1
         UNION ALL
         SELECT 'tool:' || unit, state FROM project_tool_grants WHERE project_id = ?1
         ORDER BY 1",
    )
    .bind(project_id)
    .fetch_all(&mut *tx)
    .await?;
    Ok(rows.into_iter().map(|(what, how)| [what, how]).collect())
}

/// Gives a project exactly the permissions of another.
async fn copy_permissions(tx: &mut SqliteConnection, from: &str, to: &str) -> Result<()> {
    for sql in [
        "DELETE FROM project_capabilities WHERE project_id = ?",
        "DELETE FROM project_tool_grants WHERE project_id = ?",
    ] {
        sqlx::query(sql).bind(to).execute(&mut *tx).await?;
    }
    for sql in [
        "INSERT INTO project_capabilities (project_id, capability, level, updated_at)
         SELECT ?, capability, level, ? FROM project_capabilities WHERE project_id = ?
         ORDER BY rowid",
        "INSERT INTO project_tool_grants (project_id, unit, state, created_at)
         SELECT ?, unit, state, ? FROM project_tool_grants WHERE project_id = ?
         ORDER BY created_at, rowid",
    ] {
        sqlx::query(sql)
            .bind(to)
            .bind(now_ms())
            .bind(from)
            .execute(&mut *tx)
            .await?;
    }
    Ok(())
}

/// A project of the given kind (`user` or `template`).
async fn project_of(tx: &mut SqliteConnection, id: &str, kind: &str) -> Result<Project> {
    let row: Option<ProjectRow> = sqlx::query_as(&format!(
        "SELECT {COLUMNS} FROM projects WHERE id = ? AND kind = ?"
    ))
    .bind(id)
    .bind(kind)
    .fetch_optional(&mut *tx)
    .await?;
    row.map(Into::into).ok_or(if kind == TEMPLATE {
        NO_TEMPLATE
    } else {
        StoreError::NotFound { what: "project" }
    })
}

async fn insert_project(
    tx: &mut SqliteConnection,
    kind: &str,
    name: &str,
    description: &str,
    instructions: &str,
) -> Result<Project> {
    let now = now_ms();
    let project = Project {
        id: new_id(),
        name: clean_name(name)?,
        description: description.trim().to_owned(),
        instructions: instructions.to_owned(),
        archived: false,
        pin_order: None,
        created_at: now,
        updated_at: now,
    };
    sqlx::query(
        "INSERT INTO projects (id, name, description, instructions, created_at, updated_at, kind)
         VALUES (?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(&project.id)
    .bind(&project.name)
    .bind(&project.description)
    .bind(&project.instructions)
    .bind(project.created_at)
    .bind(project.updated_at)
    .bind(kind)
    .execute(&mut *tx)
    .await?;
    Ok(project)
}

impl Store {
    /// The templates, by name, with what each one holds.
    pub async fn list_templates(&self) -> Result<Vec<ProjectTemplate>> {
        let rows: Vec<ProjectRow> = sqlx::query_as(&format!(
            "SELECT {COLUMNS} FROM projects WHERE kind = ?
             ORDER BY name COLLATE NOCASE, created_at"
        ))
        .bind(TEMPLATE)
        .fetch_all(&self.pool)
        .await?;
        let mut out = Vec::with_capacity(rows.len());
        for row in rows {
            let (files, permissions): (i64, i64) = sqlx::query_as(
                "SELECT (SELECT COUNT(*) FROM project_files WHERE project_id = ?1),
                        (SELECT COUNT(*) FROM project_capabilities WHERE project_id = ?1)
                        + (SELECT COUNT(*) FROM project_tool_grants WHERE project_id = ?1)",
            )
            .bind(&row.id)
            .fetch_one(&self.pool)
            .await?;
            out.push(ProjectTemplate {
                project: row.into(),
                files: u32::try_from(files).unwrap_or(u32::MAX),
                permissions: u32::try_from(permissions).unwrap_or(u32::MAX),
            });
        }
        Ok(out)
    }

    /// Makes a template of a project, or updates one. An update changes only what was chosen:
    /// a chosen file is added or replaces the one with its name, and no file is removed.
    pub async fn save_template(&self, input: SaveTemplate) -> Result<Project> {
        let mut tx = self.pool.begin().await?;
        let from = project_of(&mut tx, &input.project_id, "user").await?;
        let instructions = input.instructions.then_some(from.instructions.as_str());
        let id = match &input.template_id {
            None => {
                insert_project(
                    &mut tx,
                    TEMPLATE,
                    &input.name,
                    &input.description,
                    instructions.unwrap_or_default(),
                )
                .await?
                .id
            }
            Some(id) => {
                project_of(&mut tx, id, TEMPLATE).await?;
                sqlx::query(
                    "UPDATE projects SET instructions = COALESCE(?, instructions), updated_at = ?
                     WHERE id = ?",
                )
                .bind(instructions)
                .bind(now_ms())
                .bind(id)
                .execute(&mut *tx)
                .await?;
                id.clone()
            }
        };
        let mut files = files_of(&mut tx, &from.id).await?;
        files.retain(|f| input.files.contains(&f.id));
        let old = files_of(&mut tx, &id).await?;
        for (file, old) in pair(&files, &old) {
            if let Some(old) = old {
                if old.text == file.text && old.always == file.always {
                    continue;
                }
                // Its passages go with it, and out of the search index.
                sqlx::query("DELETE FROM project_files WHERE id = ?")
                    .bind(&old.id)
                    .execute(&mut *tx)
                    .await?;
            }
            copy_file(&mut tx, file, &id).await?;
        }
        if input.permissions {
            copy_permissions(&mut tx, &from.id, &id).await?;
        }
        let saved = project_of(&mut tx, &id, TEMPLATE).await?;
        tx.commit().await?;
        self.permissions_copied();
        Ok(saved)
    }

    /// How a project's files and permissions differ from a template's: what an update of the
    /// template would do.
    pub async fn template_changes(
        &self,
        project_id: &str,
        template_id: &str,
    ) -> Result<TemplateChanges> {
        let mut tx = self.pool.begin().await?;
        project_of(&mut tx, project_id, "user").await?;
        project_of(&mut tx, template_id, TEMPLATE).await?;
        let files = files_of(&mut tx, project_id).await?;
        let old = files_of(&mut tx, template_id).await?;
        Ok(TemplateChanges {
            files: pair(&files, &old)
                .into_iter()
                .map(|(f, old)| TemplateFile {
                    id: f.id.clone(),
                    change: f.change_from(old),
                })
                .collect(),
            permissions: permissions_of(&mut tx, project_id).await?
                != permissions_of(&mut tx, template_id).await?,
        })
    }

    /// A new project with a copy of all a template holds.
    pub async fn create_project_from(
        &self,
        template_id: &str,
        input: NewProject,
    ) -> Result<Project> {
        self.copy_of(template_id, "user", Some(input)).await
    }

    /// A second template with the same content, called “<name> (copy)”.
    pub async fn duplicate_template(&self, id: &str) -> Result<Project> {
        self.copy_of(id, TEMPLATE, None).await
    }

    async fn copy_of(&self, id: &str, kind: &str, named: Option<NewProject>) -> Result<Project> {
        let mut tx = self.pool.begin().await?;
        let from = project_of(&mut tx, id, TEMPLATE).await?;
        let named = named.unwrap_or_else(|| {
            // Room for the ending within the longest name.
            let name: String = from.name.chars().take(110).collect();
            NewProject {
                name: format!("{name} (copy)"),
                description: from.description.clone(),
            }
        });
        let made = insert_project(
            &mut tx,
            kind,
            &named.name,
            &named.description,
            &from.instructions,
        )
        .await?;
        for file in files_of(&mut tx, &from.id).await? {
            copy_file(&mut tx, &file, &made.id).await?;
        }
        copy_permissions(&mut tx, &from.id, &made.id).await?;
        tx.commit().await?;
        self.permissions_copied();
        Ok(made)
    }

    fn permissions_copied(&self) {
        self.capabilities_changed();
        self.grants_changed();
    }

    /// Notes that a template changed now, for “last changed” in the list. A project's own
    /// time stays: it says when the project was last worked on.
    pub(crate) async fn touch_template(&self, project_id: &str) -> Result<()> {
        sqlx::query("UPDATE projects SET updated_at = ? WHERE id = ? AND kind = ?")
            .bind(now_ms())
            .bind(project_id)
            .bind(TEMPLATE)
            .execute(&self.pool)
            .await?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use oxide_core::{Capability, CapabilityLevel, GrantState, ProjectPatch};

    use super::*;
    use crate::grants::GrantScope;
    use crate::test_util::store;

    fn named(name: &str) -> NewProject {
        NewProject {
            name: name.into(),
            description: String::new(),
        }
    }

    async fn add(s: &Store, project: &str, name: &str, kind: KnowledgeKind, text: &str) -> String {
        s.add_knowledge_file(
            project,
            NewKnowledgeFile {
                name: name.into(),
                kind,
                media_type: "text/plain".into(),
                pages: None,
                note: None,
                text: text.into(),
            },
        )
        .await
        .expect("adds")
        .id
    }

    /// A project with instructions, two files (the first always in full), a note and
    /// permissions; and the ids of the files.
    async fn joomla(s: &Store) -> (Project, Vec<String>) {
        let p = s.create_project(named("Client A")).await.expect("creates");
        let p = s
            .update_project(
                &p.id,
                ProjectPatch {
                    instructions: Some("Build with SP Page Builder.".into()),
                    ..ProjectPatch::default()
                },
            )
            .await
            .expect("updates");
        let rules = add(s, &p.id, "rules.md", KnowledgeKind::Text, "Use rows.").await;
        s.set_knowledge_always(&rules, true).await.expect("marks");
        let addons = add(s, &p.id, "docs/addons.md", KnowledgeKind::Text, "Accordion").await;
        let note = add(s, &p.id, "Client A", KnowledgeKind::Note, "Blue logo").await;
        s.set_project_capability(&p.id, Capability::Python, Some(CapabilityLevel::Full))
            .await
            .expect("sets");
        s.set_tool_grant(
            GrantScope::Project(&p.id),
            "joomla/*",
            Some(GrantState::Allowed),
        )
        .await
        .expect("grants");
        (p, vec![rules, addons, note])
    }

    fn save(project: &Project, files: &[String]) -> SaveTemplate {
        SaveTemplate {
            project_id: project.id.clone(),
            template_id: None,
            name: "PDF to Joomla".into(),
            description: "A site from a PDF".into(),
            instructions: true,
            permissions: true,
            files: files.to_vec(),
        }
    }

    async fn names(s: &Store, id: &str) -> Vec<String> {
        let files = s.knowledge_files(id).await.expect("lists");
        files.into_iter().map(|f| f.name).collect()
    }

    #[tokio::test]
    async fn a_new_project_gets_a_copy_of_all_a_template_holds() {
        let s = store().await;
        let (p, files) = joomla(&s).await;
        let t = s.save_template(save(&p, &files[..2])).await.expect("saves");
        assert_eq!(t.name, "PDF to Joomla");
        assert_eq!(t.instructions, "Build with SP Page Builder.");
        assert_eq!(names(&s, &t.id).await, ["rules.md", "docs/addons.md"]);
        // Templates have a list of their own.
        let projects = s.list_projects().await.expect("lists");
        assert_eq!(projects.len(), 1);
        assert_eq!(projects[0].id, p.id);
        let listed = s.list_templates().await.expect("lists");
        assert_eq!((listed[0].files, listed[0].permissions), (2, 2));

        let made = s
            .create_project_from(&t.id, named("Client B"))
            .await
            .expect("creates");
        assert_eq!(made.name, "Client B");
        assert_eq!(made.description, "");
        assert_eq!(made.instructions, t.instructions);
        let copied = s.knowledge_files(&made.id).await.expect("lists");
        assert_eq!(copied[0].name, "rules.md");
        assert!(copied[0].always && !copied[1].always);
        assert_eq!(
            s.project_capabilities(&made.id).await.expect("ok")[&Capability::Python],
            CapabilityLevel::Full
        );
        let grants = s
            .tool_grants(GrantScope::Project(&made.id))
            .await
            .expect("ok");
        assert_eq!(grants[0].unit, "joomla/*");
        // The copy can be searched, on its own.
        let hits = s
            .search_knowledge(&made.id, "accordion", 5)
            .await
            .expect("ok");
        assert_eq!(hits.len(), 1);

        // Copies are independent: the template can go.
        s.delete_project(&t.id).await.expect("deletes");
        assert!(s.list_templates().await.expect("ok").is_empty());
        assert_eq!(names(&s, &made.id).await.len(), 2);
        assert!(matches!(
            s.create_project_from(&t.id, named("C")).await,
            Err(StoreError::NotFound { what: "template" })
        ));
    }

    #[tokio::test]
    async fn an_update_changes_what_was_chosen_and_removes_nothing() {
        let s = store().await;
        let (p, files) = joomla(&s).await;
        let t = s.save_template(save(&p, &files)).await.expect("saves");
        let nothing_new = s.template_changes(&p.id, &t.id).await.expect("compares");
        assert!(!nothing_new.permissions);
        assert!(
            nothing_new
                .files
                .iter()
                .all(|f| f.change == KnowledgeChange::Unchanged)
        );

        // The project moves on: one file changed, one gone, one new; other permissions.
        s.delete_knowledge_file(&files[0]).await.expect("deletes");
        let rules = add(&s, &p.id, "rules.md", KnowledgeKind::Text, "Use sections.").await;
        s.delete_knowledge_file(&files[1]).await.expect("deletes");
        // A file called like the note is another thing.
        let new = add(&s, &p.id, "Client A", KnowledgeKind::Text, "Blue logo").await;
        s.set_project_capability(&p.id, Capability::Python, None)
            .await
            .expect("clears");
        s.update_project(
            &p.id,
            ProjectPatch {
                instructions: Some("Something for client A only.".into()),
                ..ProjectPatch::default()
            },
        )
        .await
        .expect("updates");
        let changes = s.template_changes(&p.id, &t.id).await.expect("compares");
        assert!(changes.permissions);
        let of = |id: &str| changes.files.iter().find(|f| f.id == id).map(|f| f.change);
        assert_eq!(of(&files[2]), Some(KnowledgeChange::Unchanged));
        assert_eq!(of(&rules), Some(KnowledgeChange::Updated));
        assert_eq!(of(&new), Some(KnowledgeChange::Added));

        let updated = s
            .save_template(SaveTemplate {
                template_id: Some(t.id.clone()),
                name: "ignored".into(),
                instructions: false,
                permissions: false,
                ..save(&p, &[rules])
            })
            .await
            .expect("updates");
        assert_eq!(updated.id, t.id);
        assert_eq!(updated.name, "PDF to Joomla");
        assert_eq!(updated.instructions, "Build with SP Page Builder.");
        let texts = s.knowledge_texts(&t.id).await.expect("ok");
        assert_eq!(texts.len(), 3, "nothing was removed");
        let rules = texts.iter().find(|f| f.file.name == "rules.md");
        assert_eq!(rules.expect("there").text, "Use sections.");
        assert_eq!(s.project_capabilities(&t.id).await.expect("ok").len(), 1);

        let updated = s
            .save_template(SaveTemplate {
                template_id: Some(t.id.clone()),
                ..save(&p, &[])
            })
            .await
            .expect("updates");
        assert_eq!(updated.instructions, "Something for client A only.");
        assert!(s.project_capabilities(&t.id).await.expect("ok").is_empty());
        assert_eq!(names(&s, &t.id).await.len(), 3);
    }

    #[tokio::test]
    async fn templates_are_duplicated_and_told_apart_from_projects() {
        let s = store().await;
        let (p, files) = joomla(&s).await;
        let t = s.save_template(save(&p, &files)).await.expect("saves");
        let copy = s.duplicate_template(&t.id).await.expect("copies");
        assert_eq!(copy.name, "PDF to Joomla (copy)");
        assert_eq!(copy.description, "A site from a PDF");
        assert_eq!(names(&s, &copy.id).await.len(), 3);
        // A project isn't a template, and a template isn't a project.
        assert!(matches!(
            s.duplicate_template(&p.id).await,
            Err(StoreError::NotFound { what: "template" })
        ));
        assert!(matches!(
            s.save_template(save(&t, &[])).await,
            Err(StoreError::NotFound { what: "project" })
        ));
        assert!(matches!(
            s.save_template(SaveTemplate {
                name: "  ".into(),
                ..save(&p, &[])
            })
            .await,
            Err(StoreError::Invalid(_))
        ));
        assert_eq!(s.list_templates().await.expect("ok").len(), 2);
    }
}
