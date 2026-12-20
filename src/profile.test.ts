import { describe, expect, it } from 'vitest'
import { mxcToHttp, updateProfile } from './profile.js'
import { fakeClient } from './test/fakes.js'

describe('mxcToHttp', () => {
  it('asks for the authenticated media endpoint', () => {
    // Synapse 1.118 removed /_matrix/media/v3 outright. Getting this wrong
    // means every avatar and every attachment 404s.
    expect(mxcToHttp(fakeClient().client, 'mxc://example.org/abc'))
      .toContain('/_matrix/client/v1/media/')
  })

  it('crops when both dimensions are given', () => {
    const url = mxcToHttp(fakeClient().client, 'mxc://example.org/abc', 64, 64)
    expect(url).toContain('w=64')
    expect(url).toContain('h=64')
    expect(url).toContain('method=crop')
  })

  it('does not crop when only one dimension is given', () => {
    expect(mxcToHttp(fakeClient().client, 'mxc://example.org/abc', 64))
      .not.toContain('method=')
  })

  it('answers nothing for an empty reference rather than building a broken URL', () => {
    expect(mxcToHttp(fakeClient().client, '')).toBeNull()
  })
})

describe('updateProfile', () => {
  it('sets the display name', async () => {
    const fake = fakeClient()
    await updateProfile(fake.client, 'Alice Apfel')
    expect(fake.profile.displayName).toBe('Alice Apfel')
  })

  it('uploads a chosen avatar and sets it', async () => {
    const fake = fakeClient({ uploadUri: 'mxc://example.org/face' })
    const result = await updateProfile(
      fake.client,
      'Alice',
      { name: 'face.png', type: 'image/png', size: 1 } as unknown as File,
    )

    expect(fake.profile.avatarUrl).toBe('mxc://example.org/face')
    // Returned as well, so the caller can show it without waiting for the
    // change to come back through a sync.
    expect(result.avatarUrl).toBe('mxc://example.org/face')
  })

  it('leaves the existing avatar alone when none was chosen', async () => {
    const fake = fakeClient()
    const result = await updateProfile(fake.client, 'Alice')

    expect(fake.uploaded).toEqual([])
    expect(fake.profile.avatarUrl).toBeUndefined()
    expect(result.avatarUrl).toBeUndefined()
  })
})
