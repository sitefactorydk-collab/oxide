//! Site crawling for Utility Apps (`oxide.web.crawl`): pages of one site, breadth first,
//! respecting the site's `robots.txt`.

use std::collections::{HashSet, VecDeque};

use serde::Serialize;
use url::Url;

use crate::tools::WebTools;
use crate::tools::html::{about, html_to_markdown};

/// Most pages one crawl reads.
pub const MAX_CRAWL_PAGES: usize = 50;
/// The user-agent token Oxide's crawler answers to in `robots.txt`.
pub const ROBOTS_AGENT: &str = "oxide";

/// One `Allow` or `Disallow` line.
#[derive(Debug, Clone, PartialEq, Eq)]
struct Rule {
    allow: bool,
    pattern: String,
}

/// The rules of `robots.txt` that apply to Oxide.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Robots {
    rules: Vec<Rule>,
    /// The `Sitemap:` lines.
    sitemaps: Vec<String>,
}

impl Robots {
    /// Parses `robots.txt`. The group naming Oxide wins over `*`; without either, all is
    /// allowed.
    pub fn parse(text: &str) -> Self {
        let mut groups: Vec<(Vec<String>, Vec<Rule>)> = Vec::new();
        let mut in_agents = false;
        let mut sitemaps = Vec::new();
        for raw in text.lines() {
            let line = raw.split('#').next().unwrap_or("").trim();
            let Some((key, value)) = line.split_once(':') else {
                continue;
            };
            let key = key.trim().to_ascii_lowercase();
            let value = value.trim();
            match key.as_str() {
                // Belongs to no group.
                "sitemap" => sitemaps.push(value.to_owned()),
                "user-agent" => {
                    if !in_agents || groups.is_empty() {
                        groups.push((Vec::new(), Vec::new()));
                    }
                    if let Some(g) = groups.last_mut() {
                        g.0.push(value.to_ascii_lowercase());
                    }
                    in_agents = true;
                }
                "allow" | "disallow" => {
                    in_agents = false;
                    if let Some(g) = groups.last_mut() {
                        // An empty `Disallow:` allows everything; it adds no rule.
                        if !value.is_empty() {
                            g.1.push(Rule {
                                allow: key == "allow",
                                pattern: value.to_owned(),
                            });
                        }
                    }
                }
                _ => in_agents = false,
            }
        }
        let pick = |want: &dyn Fn(&str) -> bool| {
            groups
                .iter()
                .filter(|(agents, _)| agents.iter().any(|a| want(a)))
                .flat_map(|(_, rules)| rules.clone())
                .collect::<Vec<_>>()
        };
        let own = pick(&|a: &str| a.contains(ROBOTS_AGENT));
        let has_own = groups
            .iter()
            .any(|(agents, _)| agents.iter().any(|a| a.contains(ROBOTS_AGENT)));
        let rules = if has_own {
            own
        } else {
            pick(&|a: &str| a == "*")
        };
        Self { rules, sitemaps }
    }

    /// Whether a path (with its query) may be read. The longest matching rule wins; `Allow`
    /// wins a tie.
    pub fn allows(&self, path: &str) -> bool {
        let mut best: Option<(usize, bool)> = None;
        for r in &self.rules {
            if matches(&r.pattern, path) {
                let len = r.pattern.len();
                match best {
                    Some((l, a)) if l > len || (l == len && a) => {}
                    _ => best = Some((len, r.allow)),
                }
            }
        }
        best.is_none_or(|(_, allow)| allow)
    }
}

/// `robots.txt` pattern matching: a prefix match with `*` for any run and `$` for the end.
fn matches(pattern: &str, path: &str) -> bool {
    let (pattern, anchored) = match pattern.strip_suffix('$') {
        Some(p) => (p, true),
        None => (pattern, false),
    };
    let parts: Vec<&str> = pattern.split('*').collect();
    let mut at = 0;
    for (i, part) in parts.iter().enumerate() {
        if i == 0 {
            if !path.starts_with(part) {
                return false;
            }
            at = part.len();
            continue;
        }
        if part.is_empty() {
            continue;
        }
        match path[at..].find(part) {
            Some(pos) => at += pos + part.len(),
            None => return false,
        }
    }
    if anchored {
        // The last literal part must end the path (or the pattern ends with `*`).
        let last = parts.last().copied().unwrap_or("");
        return last.is_empty() || path.ends_with(last) && at == path.len();
    }
    true
}

/// Links (`href` of `<a>` and `<link rel=…>` are not followed; only anchors) in a page,
/// made absolute, without fragments.
pub fn links(html: &str, base: &Url) -> Vec<Url> {
    let lower = html.to_ascii_lowercase();
    let mut out = Vec::new();
    let mut at = 0;
    while let Some(rel) = lower[at..].find("<a") {
        let start = at + rel;
        let Some(end_rel) = lower[start..].find('>') else {
            break;
        };
        let end = start + end_rel;
        let tag = &html[start..end];
        let tag_lower = &lower[start..end];
        at = end;
        // `<abbr>`, `<area>`, … aren't anchors.
        if !tag_lower[2..].starts_with(|c: char| c.is_whitespace()) {
            continue;
        }
        let Some(h) = tag_lower.find("href") else {
            continue;
        };
        let rest = tag[h + 4..].trim_start();
        let Some(rest) = rest.strip_prefix('=') else {
            continue;
        };
        let rest = rest.trim_start();
        let value = match rest.chars().next() {
            Some(q @ ('"' | '\'')) => rest[1..].split(q).next().unwrap_or(""),
            _ => rest
                .split(|c: char| c.is_whitespace() || c == '>')
                .next()
                .unwrap_or(""),
        };
        let value = crate::tools::html::decode_entities(value.trim());
        if value.is_empty()
            || value.starts_with('#')
            || value.starts_with("mailto:")
            || value.starts_with("javascript:")
            || value.starts_with("tel:")
        {
            continue;
        }
        if let Ok(mut u) = base.join(&value) {
            u.set_fragment(None);
            if matches!(u.scheme(), "http" | "https") {
                out.push(u);
            }
        }
    }
    out
}

/// Most addresses taken from a site's sitemaps, and most sitemap files opened for them.
const MAX_SITEMAP_URLS: usize = 500;
const MAX_SITEMAPS: usize = 6;

/// The addresses in a sitemap (`<loc>`), and whether they are more sitemaps.
fn sitemap_locs(xml: &str) -> (Vec<String>, bool) {
    let index = xml.contains("<sitemapindex");
    let mut out = Vec::new();
    let mut rest = xml;
    while let Some(at) = rest.find("<loc>") {
        rest = &rest[at + 5..];
        let Some(end) = rest.find("</loc>") else {
            break;
        };
        let raw = rest[..end].trim();
        let raw = raw
            .strip_prefix("<![CDATA[")
            .and_then(|r| r.strip_suffix("]]>"))
            .unwrap_or(raw)
            .trim();
        out.push(crate::tools::html::decode_entities(raw));
        rest = &rest[end..];
    }
    (out, index)
}

/// Pages the site's own sitemaps name (the ones in `robots.txt`, else `/sitemap.xml`).
async fn sitemap_pages(web: &WebTools, start: &Url, robots: &Robots) -> Vec<Url> {
    let mut files: VecDeque<String> = if robots.sitemaps.is_empty() {
        start
            .join("/sitemap.xml")
            .map(|u| u.to_string())
            .into_iter()
            .collect()
    } else {
        robots.sitemaps.iter().cloned().collect()
    };
    let origin = start.origin();
    let ours = |s: &str| {
        Url::parse(s)
            .ok()
            .filter(|u| u.origin() == origin)
            .map(|mut u| {
                u.set_fragment(None);
                u
            })
    };
    let mut out = Vec::new();
    for _ in 0..MAX_SITEMAPS {
        let Some(file) = files.pop_front() else { break };
        // Only the site itself is asked, also for files a sitemap names.
        let Some(url) = ours(&file) else { continue };
        let Ok(page) = web.fetch_raw(url.as_str()).await else {
            continue;
        };
        let (locs, index) = sitemap_locs(&page.text);
        if index {
            files.extend(locs);
        } else {
            out.extend(locs.iter().filter_map(|l| ours(l)));
        }
        if out.len() >= MAX_SITEMAP_URLS {
            break;
        }
    }
    out.truncate(MAX_SITEMAP_URLS);
    out
}

/// What a crawl found.
#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CrawlResult {
    pub pages: Vec<CrawledPage>,
    pub skipped: Vec<SkippedPage>,
    /// `robots.txt` was found and followed.
    pub robots: bool,
    /// Pages found but not opened, because the limit was reached first.
    pub left: usize,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CrawledPage {
    pub url: String,
    pub title: Option<String>,
    /// Markdown, or the page's HTML when asked for.
    pub content: String,
    pub depth: u32,
    /// The page's own description and language, when it gives them.
    pub description: Option<String>,
    pub lang: Option<String>,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SkippedPage {
    pub url: String,
    pub reason: String,
}

/// What to crawl.
#[derive(Debug, Clone)]
pub struct CrawlRequest {
    pub start: String,
    pub max_pages: usize,
    pub max_depth: u32,
    /// Keep the pages' HTML instead of Markdown.
    pub html: bool,
    /// Only pages whose path fits one of these are kept (`/blog/*`; none: all). The start page
    /// is always read for its links.
    pub include: Vec<String>,
    /// Pages whose path fits one of these aren't opened.
    pub exclude: Vec<String>,
}

/// A page read or skipped, as it happens.
#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CrawlProgress {
    pub url: String,
    pub title: Option<String>,
    /// Why it was skipped; `None` for a page that was read.
    pub skipped: Option<String>,
    /// Pages read so far.
    pub read: usize,
    /// Pages found but not opened yet.
    pub waiting: usize,
}

/// Files the crawler doesn't open as pages.
fn looks_like_file(u: &Url) -> bool {
    let path = u.path().to_ascii_lowercase();
    [
        ".png", ".jpg", ".jpeg", ".gif", ".webp", ".svg", ".pdf", ".zip", ".mp4", ".mp3", ".css",
        ".js", ".ico", ".woff", ".woff2", ".xml", ".json",
    ]
    .iter()
    .any(|ext| path.ends_with(ext))
}

/// Crawls pages of the start URL's site (same scheme, host and port), breadth first.
/// `cancelled` is checked between pages; `heard` is told about each page.
pub async fn crawl(
    web: &WebTools,
    req: &CrawlRequest,
    cancelled: &(dyn Fn() -> bool + Send + Sync),
    heard: &(dyn Fn(CrawlProgress) + Send + Sync),
) -> Result<CrawlResult, String> {
    let start =
        Url::parse(req.start.trim()).map_err(|_| format!("“{}” isn't a valid URL", req.start))?;
    if !matches!(start.scheme(), "http" | "https") {
        return Err("only http and https sites can be crawled".into());
    }
    let max_pages = req.max_pages.clamp(1, MAX_CRAWL_PAGES);
    let origin = start.origin();
    let robots_url = start
        .join("/robots.txt")
        .map_err(|_| "the site's robots.txt address couldn't be made".to_owned())?;
    let (robots, found) = match web.fetch_raw(robots_url.as_str()).await {
        Ok(p) if !p.content_type.contains("html") => (Robots::parse(&p.text), true),
        _ => (Robots::default(), false),
    };
    let mut result = CrawlResult {
        pages: Vec::new(),
        skipped: Vec::new(),
        robots: found,
        left: 0,
    };
    let excluded = |u: &Url| req.exclude.iter().any(|p| matches(p, u.path()));
    let included =
        |u: &Url| req.include.is_empty() || req.include.iter().any(|p| matches(p, u.path()));
    let skip = |result: &mut CrawlResult, url: &Url, reason: String, waiting: usize| {
        heard(CrawlProgress {
            url: url.to_string(),
            title: None,
            skipped: Some(reason.clone()),
            read: result.pages.len(),
            waiting,
        });
        result.skipped.push(SkippedPage {
            url: url.to_string(),
            reason,
        });
    };
    let mut seen: HashSet<String> = HashSet::new();
    let mut queue: VecDeque<(Url, u32)> = VecDeque::new();
    seen.insert(start.to_string());
    queue.push_back((start.clone(), 0));
    let mut sitemap_read = false;
    loop {
        if cancelled() {
            break;
        }
        // The site's links come first: they show what matters. Its sitemap fills the rest.
        if queue.is_empty() && !sitemap_read && result.pages.len() < max_pages && req.max_depth > 0
        {
            sitemap_read = true;
            for u in sitemap_pages(web, &start, &robots).await {
                if !looks_like_file(&u)
                    && included(&u)
                    && !excluded(&u)
                    && seen.insert(u.to_string())
                {
                    queue.push_back((u, 1));
                }
            }
        }
        let Some((url, depth)) = queue.pop_front() else {
            break;
        };
        if result.pages.len() >= max_pages {
            result.left = queue.len() + 1;
            break;
        }
        let path_q = match url.query() {
            Some(q) => format!("{}?{q}", url.path()),
            None => url.path().to_owned(),
        };
        if !robots.allows(&path_q) {
            skip(
                &mut result,
                &url,
                "robots.txt disallows it".into(),
                queue.len(),
            );
            continue;
        }
        let page = match web.fetch_raw(url.as_str()).await {
            Ok(p) => p,
            Err(e) => {
                skip(&mut result, &url, e, queue.len());
                continue;
            }
        };
        let final_url = Url::parse(&page.url).unwrap_or(url.clone());
        if final_url.origin() != origin {
            let reason = format!("it redirects to another site ({final_url})");
            skip(&mut result, &url, reason, queue.len());
            continue;
        }
        let is_html = page.content_type.contains("html");
        let readable = is_html.then(|| html_to_markdown(&page.text, Some(&final_url)));
        if is_html && depth < req.max_depth {
            for link in links(&page.text, &final_url) {
                if link.origin() != origin
                    || looks_like_file(&link)
                    || !included(&link)
                    || excluded(&link)
                {
                    continue;
                }
                if seen.insert(link.to_string()) {
                    queue.push_back((link, depth + 1));
                }
            }
        }
        // The start page was only read for its links.
        if depth == 0 && !included(&final_url) {
            continue;
        }
        let about = if is_html {
            about(&page.text)
        } else {
            Default::default()
        };
        let (title, content) = match readable {
            Some(r) if !req.html => (r.title, r.markdown),
            Some(r) => (r.title, page.text),
            None => (None, page.text),
        };
        heard(CrawlProgress {
            url: final_url.to_string(),
            title: title.clone(),
            skipped: None,
            read: result.pages.len() + 1,
            waiting: queue.len(),
        });
        result.pages.push(CrawledPage {
            url: final_url.to_string(),
            title,
            content,
            depth,
            description: about.description,
            lang: about.lang,
        });
    }
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn robots_rules_follow_the_longest_match() {
        let r = Robots::parse(
            "User-agent: *\nDisallow: /private/\nAllow: /private/open\nDisallow: /*.pdf$\n\
             \nUser-agent: Googlebot\nDisallow: /\n",
        );
        assert!(r.allows("/"));
        assert!(r.allows("/blog/post"));
        assert!(!r.allows("/private/x"));
        assert!(r.allows("/private/open/page"));
        assert!(!r.allows("/files/a.pdf"));
        assert!(r.allows("/files/a.pdf?x=1"));
    }

    #[test]
    fn a_group_for_oxide_wins_over_the_star_group() {
        let r = Robots::parse("User-agent: *\nDisallow: /\n\nUser-agent: Oxide\nAllow: /\n");
        assert!(r.allows("/anything"));
        let r = Robots::parse("User-agent: *\nDisallow: /\n");
        assert!(!r.allows("/anything"));
        let r = Robots::parse("User-agent: a\nUser-agent: oxide\nDisallow: /x\n");
        assert!(!r.allows("/x/1"));
        assert!(r.allows("/y"));
        assert!(Robots::parse("").allows("/z"));
        assert!(Robots::parse("User-agent: *\nDisallow:\n").allows("/z"));
    }

    #[test]
    fn sitemaps_give_their_addresses() {
        let r = Robots::parse(
            "Sitemap: https://a.b/one.xml\nUser-agent: *\nDisallow: /x\nsitemap: https://a.b/two.xml\n",
        );
        assert_eq!(
            r.sitemaps,
            vec!["https://a.b/one.xml", "https://a.b/two.xml"]
        );
        assert!(!r.allows("/x"));
        let (locs, index) = sitemap_locs(
            "<urlset><url><loc> https://a.b/?a=1&amp;b=2 </loc></url><url><loc><![CDATA[https://a.b/c]]></loc></url></urlset>",
        );
        assert_eq!(locs, vec!["https://a.b/?a=1&b=2", "https://a.b/c"]);
        assert!(!index);
        assert!(sitemap_locs("<sitemapindex><sitemap><loc>x</loc></sitemap></sitemapindex>").1);
    }

    #[test]
    fn links_are_absolute_and_skip_non_pages() {
        let base = Url::parse("https://example.com/docs/").expect("url");
        let html = r##"<a href="a.html">A</a> <A HREF='/b'>B</A> <a class=x href=c#top>C</a>
            <a href="#here">h</a> <a href="mailto:x@y">m</a> <abbr href="nope">
            <a href="https://other.org/z">Z</a> <a href="/q?x=1&amp;y=2">Q</a>"##;
        let got: Vec<String> = links(html, &base)
            .into_iter()
            .map(|u| u.to_string())
            .collect();
        assert_eq!(
            got,
            vec![
                "https://example.com/docs/a.html",
                "https://example.com/b",
                "https://example.com/docs/c",
                "https://other.org/z",
                "https://example.com/q?x=1&y=2",
            ]
        );
    }
}
