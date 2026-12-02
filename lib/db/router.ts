import type { FetchLike } from '@/lib/api/http'

import {
  authenticateRequest,
  checkActiveGuard,
  checkAdminGuard,
  checkEditorGuard,
  handleForgotPassword,
  handleGetApproval,
  handleGetMe,
  handleLogin,
  handleLogout,
  handleNotifyPending,
  handlePostApproval,
  handleRegister,
  handleResetPassword,
  type AuthenticatedAccount
} from './handlers/auth'
import {
  handleAppendImport,
  handleCreateEvent,
  handleCreateGallery,
  handleCreateRelationship,
  handleDeleteEvent,
  handleDeleteGallery,
  handleDeleteRelationship,
  handleExportData,
  handleGetSettings,
  handleHealth,
  handleListEvents,
  handleListGallery,
  handleListRelationships,
  handleRestoreBackup,
  handleUpdateEvent,
  handleUpdateGallery,
  handleUpdateSettings,
  handleUploadAvatar,
  handleUploadGallery
} from './handlers/domain'
import {
  handleCreatePerson,
  handleDeletePerson,
  handleDeletePrivateDetails,
  handleGetPerson,
  handleGetPrivateDetails,
  handleListPersons,
  handleLunarRecompute,
  handleMergePersons,
  handleUpdateGenerations,
  handleUpdatePerson,
  handleUpsertPrivateDetails
} from './handlers/persons'
import {
  handleAdminCreateUser,
  handleAdminDeleteUser,
  handleAdminListUsers,
  handleAdminSetUserRole,
  handleAdminSetUserStatus
} from './handlers/users'
import { errorResponse } from './helpers'

function normalizeGiaphaSegments(pathname: string): string[] {
  const stripped = pathname
    .replace(/^\/api\/v1\/giapha\/?/, '')
    .replace(/^\/api\/giapha\/?/, '')
    .replace(/^\/+|\/+$/g, '')
  if (!stripped) return []
  return stripped.split('/').map((s) => decodeURIComponent(s))
}

async function withActive(
  request: Request,
  fn: (acc: AuthenticatedAccount) => Promise<Response> | Response
): Promise<Response> {
  const auth = await authenticateRequest(request)
  if (!auth.ok) return auth.response
  const guard = checkActiveGuard(auth.account)
  if (guard) return guard
  return fn(auth.account)
}

async function withEditor(
  request: Request,
  fn: (acc: AuthenticatedAccount) => Promise<Response> | Response
): Promise<Response> {
  const auth = await authenticateRequest(request)
  if (!auth.ok) return auth.response
  const guard = checkEditorGuard(auth.account)
  if (guard) return guard
  return fn(auth.account)
}

async function withAdmin(
  request: Request,
  fn: (acc: AuthenticatedAccount) => Promise<Response> | Response
): Promise<Response> {
  const auth = await authenticateRequest(request)
  if (!auth.ok) return auth.response
  const guard = checkAdminGuard(auth.account)
  if (guard) return guard
  return fn(auth.account)
}

export async function dispatchGiaphaRequest(
  request: Request
): Promise<Response> {
  const url = new URL(request.url)
  const method = request.method.toUpperCase()
  const seg = normalizeGiaphaSegments(url.pathname)

  // Public health & approval routes
  if (seg.length === 1 && seg[0] === 'health' && method === 'GET') {
    return handleHealth()
  }
  if (seg.length === 2 && seg[0] === 'approval') {
    if (method === 'GET') return handleGetApproval(seg[1])
    if (method === 'POST') return handlePostApproval(seg[1])
  }

  // Auth routes
  if (seg[0] === 'auth') {
    if (seg.length === 2 && seg[1] === 'register' && method === 'POST') {
      return handleRegister(request)
    }
    if (seg.length === 2 && seg[1] === 'login' && method === 'POST') {
      return handleLogin(request)
    }
    if (seg.length === 2 && seg[1] === 'forgot-password' && method === 'POST') {
      return handleForgotPassword(request)
    }
    if (seg.length === 2 && seg[1] === 'reset-password' && method === 'POST') {
      return handleResetPassword(request)
    }
    if (seg.length === 2 && seg[1] === 'me' && method === 'GET') {
      const auth = await authenticateRequest(request)
      if (!auth.ok) return auth.response
      return handleGetMe(auth.account)
    }
    if (seg.length === 2 && seg[1] === 'logout' && method === 'POST') {
      const auth = await authenticateRequest(request)
      if (!auth.ok) return auth.response
      return handleLogout(request, auth.account)
    }
    if (seg.length === 2 && seg[1] === 'notify-pending' && method === 'POST') {
      const auth = await authenticateRequest(request)
      if (!auth.ok) return auth.response
      return handleNotifyPending(request, auth.account)
    }
  }

  // Admin user management
  if (seg[0] === 'admin' && seg[1] === 'users') {
    if (seg.length === 2 && method === 'GET') {
      return withAdmin(request, () => handleAdminListUsers())
    }
    if (seg.length === 2 && method === 'POST') {
      return withAdmin(request, () => handleAdminCreateUser(request))
    }
    if (seg.length === 4 && seg[3] === 'role' && method === 'PUT') {
      return withAdmin(request, (acc) =>
        handleAdminSetUserRole(request, acc, seg[2])
      )
    }
    if (seg.length === 4 && seg[3] === 'status' && method === 'PUT') {
      return withAdmin(request, (acc) =>
        handleAdminSetUserStatus(request, acc, seg[2])
      )
    }
    if (seg.length === 3 && method === 'DELETE') {
      return withAdmin(request, (acc) => handleAdminDeleteUser(acc, seg[2]))
    }
  }

  // Persons & private details
  if (seg[0] === 'persons') {
    if (seg.length === 1 && method === 'GET') {
      return withActive(request, () => handleListPersons(request))
    }
    if (seg.length === 1 && method === 'POST') {
      return withEditor(request, () => handleCreatePerson(request))
    }
    if (seg.length === 2 && seg[1] === 'generations' && method === 'POST') {
      return withEditor(request, () => handleUpdateGenerations(request))
    }
    if (seg.length === 2 && seg[1] === 'lunar-recompute' && method === 'POST') {
      return withAdmin(request, () => handleLunarRecompute(request))
    }
    if (seg.length === 2 && seg[1] === 'merge' && method === 'POST') {
      return withAdmin(request, () => handleMergePersons(request))
    }
    if (seg.length === 2) {
      if (method === 'GET') {
        return withActive(request, (acc) =>
          handleGetPerson(request, acc, seg[1])
        )
      }
      if (method === 'PUT') {
        return withEditor(request, () => handleUpdatePerson(request, seg[1]))
      }
      if (method === 'DELETE') {
        return withEditor(request, () => handleDeletePerson(seg[1]))
      }
    }
    if (seg.length === 3 && seg[2] === 'private') {
      if (method === 'GET') {
        return withAdmin(request, () => handleGetPrivateDetails(seg[1]))
      }
      if (method === 'PUT') {
        return withAdmin(request, () =>
          handleUpsertPrivateDetails(request, seg[1])
        )
      }
      if (method === 'DELETE') {
        return withAdmin(request, () => handleDeletePrivateDetails(seg[1]))
      }
    }
  }

  // Relationships
  if (seg[0] === 'relationships') {
    if (seg.length === 1 && method === 'GET') {
      return withActive(request, () => handleListRelationships(request))
    }
    if (seg.length === 1 && method === 'POST') {
      return withEditor(request, () => handleCreateRelationship(request))
    }
    if (seg.length === 2 && method === 'DELETE') {
      return withEditor(request, () => handleDeleteRelationship(seg[1]))
    }
  }

  // Custom events
  if (seg[0] === 'events') {
    if (seg.length === 1 && method === 'GET') {
      return withActive(request, () => handleListEvents())
    }
    if (seg.length === 1 && method === 'POST') {
      return withActive(request, (acc) => handleCreateEvent(request, acc))
    }
    if (seg.length === 2 && method === 'PUT') {
      return withActive(request, (acc) =>
        handleUpdateEvent(request, acc, seg[1])
      )
    }
    if (seg.length === 2 && method === 'DELETE') {
      return withActive(request, (acc) => handleDeleteEvent(acc, seg[1]))
    }
  }

  // Family settings
  if (seg[0] === 'settings') {
    if (seg.length === 1 && method === 'GET') {
      return withActive(request, () => handleGetSettings())
    }
    if (seg.length === 1 && method === 'PUT') {
      return withEditor(request, () => handleUpdateSettings(request))
    }
  }

  // Gallery & uploads
  if (seg[0] === 'gallery') {
    if (seg.length === 1 && method === 'GET') {
      return withActive(request, () => handleListGallery(request))
    }
    if (seg.length === 1 && method === 'POST') {
      return withAdmin(request, (acc) => handleCreateGallery(request, acc))
    }
    if (seg.length === 2 && method === 'PUT') {
      return withAdmin(request, () => handleUpdateGallery(request, seg[1]))
    }
    if (seg.length === 2 && method === 'DELETE') {
      return withAdmin(request, () => handleDeleteGallery(seg[1]))
    }
  }
  if (seg[0] === 'upload' && seg.length === 2 && method === 'POST') {
    if (seg[1] === 'avatar') {
      return withEditor(request, () => handleUploadAvatar(request))
    }
    if (seg[1] === 'gallery') {
      return withAdmin(request, () => handleUploadGallery(request))
    }
  }

  // Data export / restore / append
  if (seg[0] === 'data' && seg.length === 2) {
    if (seg[1] === 'export' && method === 'GET') {
      return withAdmin(request, () => handleExportData())
    }
    if (seg[1] === 'restore' && method === 'POST') {
      return withAdmin(request, (acc) => handleRestoreBackup(request, acc))
    }
    if (seg[1] === 'append' && method === 'POST') {
      return withAdmin(request, (acc) => handleAppendImport(request, acc))
    }
  }

  return errorResponse(404, 'Endpoint không tồn tại')
}

export const INTERNAL_SQL_BASE_URL = 'http://giapha.internal'

export const directSqlFetch: FetchLike = async (input, init) => {
  const req = input instanceof Request ? input : new Request(input, init)
  return dispatchGiaphaRequest(req)
}
