'use client';

import { BadgeCheck, X } from 'lucide-react';
import { useState } from 'react';
import { deletePost, savePost } from '@/app/console-actions';
import type { BlogPostAdmin, PostKind } from '@/lib/types';
import { CompanyPicker, type PickedCompany } from './company-picker';
import { ActionForm, Field, inputClass, Submit } from './form';
import { Markdown } from './markdown';

const KINDS: Array<{ value: PostKind; label: string; hint: string }> = [
  { value: 'article', label: 'Article', hint: 'Guides and news by our team' },
  { value: 'company-feature', label: 'Company feature', hint: 'A post about one company' },
  { value: 'interview', label: 'Personal interview', hint: 'A founder or leader in their own words' },
];

/** Write and publish a blog post. Company posts link to the company and show on its profile. */
export function PostEditor({ post }: { post?: BlogPostAdmin }) {
  const [kind, setKind] = useState<PostKind>(post?.kind ?? 'article');
  const [company, setCompany] = useState<PickedCompany | null>(post?.company ?? null);
  const [body, setBody] = useState(post?.body ?? '');
  const [tab, setTab] = useState<'write' | 'preview'>('write');
  const live = post?.status === 'published';
  const needsCompany = kind !== 'article';

  return (
    <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1fr)_340px]">
      <ActionForm action={savePost} className="contents" savedText={live ? 'Saved. The live post updates within a minute.' : 'Saved'}>
        {post && <input type="hidden" name="id" value={post._id} />}
        <input type="hidden" name="status" value={post?.status ?? 'draft'} />
        <input type="hidden" name="companySlug" value={needsCompany ? (company?.slug ?? '') : ''} />
        <div className="min-w-0 space-y-5">
          <fieldset>
            <legend className="text-sm font-medium text-ink">Type of post</legend>
            <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-3">
              {KINDS.map((item) => (
                <label key={item.value} className={`cursor-pointer rounded-xl border px-4 py-3 transition-colors ${kind === item.value ? 'border-accent bg-accent-tint' : 'border-line bg-surface hover:border-line-strong'}`}>
                  <input type="radio" name="kind" value={item.value} checked={kind === item.value} onChange={() => setKind(item.value)} className="sr-only" />
                  <span className="block text-sm font-semibold text-ink">{item.label}</span>
                  <span className="block text-xs text-ink-faint">{item.hint}</span>
                </label>
              ))}
            </div>
          </fieldset>

          {needsCompany && (
            <div className="rounded-xl border border-line bg-surface p-4">
              <p className="text-sm font-medium text-ink">Company</p>
              {company ? (
                <p className="mt-2 flex items-center justify-between gap-3 rounded-lg bg-paper px-3 py-2 text-sm">
                  <span className="inline-flex items-center gap-1.5 font-medium">
                    {company.name}
                    {company.verified && <BadgeCheck className="size-4 text-accent" aria-label="Verified" />}
                  </span>
                  <button type="button" onClick={() => setCompany(null)} aria-label="Change company" className="rounded p-1 text-ink-soft hover:text-danger">
                    <X className="size-4" aria-hidden="true" />
                  </button>
                </p>
              ) : (
                <div className="mt-2">
                  <CompanyPicker onPick={setCompany} placeholder="Find a live company" />
                </div>
              )}
              {kind === 'interview' && (
                <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <Field label="Person interviewed">
                    <input name="intervieweeName" defaultValue={post?.interviewee.name} maxLength={120} className={inputClass} />
                  </Field>
                  <Field label="Their role">
                    <input name="intervieweeRole" defaultValue={post?.interviewee.role} maxLength={160} placeholder="Founder and CEO" className={inputClass} />
                  </Field>
                </div>
              )}
            </div>
          )}

          <Field label="Title">
            <input name="title" defaultValue={post?.title} required minLength={5} maxLength={160} className={`${inputClass} font-display text-lg`} />
          </Field>
          <Field label="Summary" hint="One or two lines for cards and search results">
            <textarea name="excerpt" defaultValue={post?.excerpt} rows={2} maxLength={300} className={inputClass} />
          </Field>

          <div>
            <div className="flex items-end justify-between">
              <span className="text-sm font-medium text-ink">Post</span>
              <div role="tablist" className="flex rounded-full bg-paper-deep p-0.5 text-sm">
                {(['write', 'preview'] as const).map((value) => (
                  <button
                    key={value}
                    type="button"
                    role="tab"
                    aria-selected={tab === value}
                    onClick={() => setTab(value)}
                    className={`rounded-full px-3 py-1 font-medium capitalize ${tab === value ? 'bg-surface text-ink shadow-sm' : 'text-ink-soft'}`}
                  >
                    {value}
                  </button>
                ))}
              </div>
            </div>
            <textarea
              name="body"
              value={body}
              onChange={(event) => setBody(event.target.value)}
              rows={22}
              maxLength={60_000}
              aria-label="Post"
              className={`${inputClass} font-mono text-[13px] leading-6 ${tab === 'write' ? '' : 'hidden'}`}
            />
            {tab === 'preview' && (
              <div className="mt-1 min-h-96 rounded-xl border border-line bg-surface px-6 py-5">
                {body.trim() ? <Markdown source={body} className="prose-post" /> : <p className="text-sm text-ink-faint">Nothing written yet.</p>}
              </div>
            )}
            <p className="mt-1 text-xs text-ink-faint">
              ## Heading, ### Small heading, **bold**, *italic*, [link text](https://…), - list item, &gt; quote. About {Math.max(1, Math.round(body.split(/\s+/).filter(Boolean).length / 200))} min read.
            </p>
          </div>
        </div>

        <aside className="space-y-5">
          <div className="rounded-[var(--radius-card)] border border-line bg-surface p-5 shadow-[var(--shadow-card)]">
            <p className="text-sm text-ink-soft">
              Status: <span className="font-semibold text-ink">{live ? 'Live on the site' : 'Draft'}</span>
            </p>
            <div className="mt-4 flex flex-col gap-2">
              {live ? (
                <>
                  <Submit name="intent" value="save">
                    Save changes
                  </Submit>
                  <Submit name="intent" value="unpublish" tone="plain" pendingText="Moving to drafts…">
                    Move back to drafts
                  </Submit>
                </>
              ) : (
                <>
                  <Submit name="intent" value="publish" pendingText="Publishing…">
                    Publish
                  </Submit>
                  <Submit name="intent" value="save" tone="plain">
                    Save draft
                  </Submit>
                </>
              )}
            </div>
          </div>
          <div className="space-y-4 rounded-[var(--radius-card)] border border-line bg-surface p-5 shadow-[var(--shadow-card)]">
            <Field label="Cover image address" hint="A full https:// link to a wide image">
              <input name="coverUrl" type="url" defaultValue={post?.coverUrl} maxLength={500} className={inputClass} />
            </Field>
            <Field label="Author name">
              <input name="authorName" defaultValue={post?.authorName ?? 'Accelfied team'} maxLength={120} className={inputClass} />
            </Field>
            <Field label="Tags" hint="Separated by commas, up to 10">
              <input name="tags" defaultValue={post?.tags.join(', ')} maxLength={500} className={inputClass} />
            </Field>
            <Field label="Page address" hint={post ? `/blog/${post.slug}` : 'Made from the title if left empty'}>
              <input name="slug" defaultValue={post?.slug} maxLength={120} pattern="[a-z0-9]+(-[a-z0-9]+)*" className={inputClass} />
            </Field>
          </div>
          <div className="space-y-4 rounded-[var(--radius-card)] border border-line bg-surface p-5 shadow-[var(--shadow-card)]">
            <p className="text-sm font-medium text-ink">Search engines</p>
            <Field label="Title" hint="Up to 70 characters. Uses the post title if empty">
              <input name="seoTitle" defaultValue={post?.seoTitle} maxLength={70} className={inputClass} />
            </Field>
            <Field label="Description" hint="Up to 170 characters. Uses the summary if empty">
              <textarea name="seoDescription" defaultValue={post?.seoDescription} rows={3} maxLength={170} className={inputClass} />
            </Field>
          </div>
        </aside>
      </ActionForm>
      {post && (
        <details className="xl:col-start-1">
          <summary className="cursor-pointer text-sm font-medium text-danger">Delete this post</summary>
          <ActionForm action={deletePost} className="mt-3">
            <input type="hidden" name="id" value={post._id} />
            <p className="text-sm text-ink-soft">The post is removed from the site and cannot be brought back.</p>
            <Submit tone="stop" pendingText="Deleting…" className="mt-3">
              Yes, delete it
            </Submit>
          </ActionForm>
        </details>
      )}
    </div>
  );
}
