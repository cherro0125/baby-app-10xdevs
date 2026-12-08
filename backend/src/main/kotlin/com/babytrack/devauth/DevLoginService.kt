package com.babytrack.devauth

import com.babytrack.auth.JwtService
import com.babytrack.contraction.ContractionRepository
import com.babytrack.feeding.FeedingRepository
import com.babytrack.partner.PartnerInviteRepository
import com.babytrack.partner.PartnerLink
import com.babytrack.partner.PartnerLinkRepository
import com.babytrack.sleep.SleepRepository
import com.babytrack.user.User
import com.babytrack.user.UserRepository
import org.springframework.context.annotation.Profile
import org.springframework.stereotype.Service
import org.springframework.transaction.annotation.Transactional

private data class TestAccount(val googleSub: String, val email: String, val displayName: String)

private val TEST_ACCOUNTS = mapOf(
    "A" to TestAccount("e2e-test-a", "e2e-a@babytrack.test", "E2E A"),
    "B" to TestAccount("e2e-test-b", "e2e-b@babytrack.test", "E2E B"),
)

data class DevLoginResult(val token: String, val user: User)

/**
 * Password-less login for the two fixed E2E test accounts. Exists only in the dev profile. It creates
 * or modifies only the two test users, and removes any partner link between a test account and another
 * user (which unlinks that other user too).
 *
 * Logins must be sequential (the E2E runner logs in A, then B): users and the link are found, then
 * saved, so two concurrent first logins can collide on the unique constraints and one gets a 500.
 */
@Service
// Never with prod, even if both profiles are active (dev,prod would otherwise run on Cloud SQL)
@Profile("dev & !prod")
class DevLoginService(
    private val userRepository: UserRepository,
    private val partnerLinkRepository: PartnerLinkRepository,
    private val partnerInviteRepository: PartnerInviteRepository,
    private val feedingRepository: FeedingRepository,
    private val sleepRepository: SleepRepository,
    private val contractionRepository: ContractionRepository,
    private val jwtService: JwtService,
) {
    @Transactional
    fun login(account: String, reset: Boolean): DevLoginResult {
        val a = upsert(TEST_ACCOUNTS.getValue("A"))
        val b = upsert(TEST_ACCOUNTS.getValue("B"))
        ensureLinked(a, b)
        if (reset) {
            val ids = listOf(a.id, b.id)
            feedingRepository.deleteByUserIdIn(ids)
            sleepRepository.deleteByUserIdIn(ids)
            contractionRepository.deleteByUserIdIn(ids)
            ids.forEach { partnerInviteRepository.deleteByInviterIdAndAcceptedAtIsNull(it) }
        }
        val user = if (account == "A") a else b
        return DevLoginResult(jwtService.issue(user.id, user.email), user)
    }

    private fun upsert(account: TestAccount): User =
        userRepository.findByGoogleSub(account.googleSub)
            ?: userRepository.save(
                User(googleSub = account.googleSub, email = account.email, displayName = account.displayName),
            )

    private fun ensureLinked(a: User, b: User) {
        for ((user, partner) in listOf(a to b, b to a)) {
            val link = partnerLinkRepository.findByUserAIdOrUserBId(user.id, user.id) ?: continue
            val linkedTo = if (link.userAId == user.id) link.userBId else link.userAId
            // A test account linked to someone else (e.g. a real account) is unlinked from them
            if (linkedTo != partner.id) partnerLinkRepository.deleteByUserId(user.id)
        }
        if (partnerLinkRepository.findByUserAIdOrUserBId(a.id, a.id) == null) {
            val (userAId, userBId) = if (a.id < b.id) a.id to b.id else b.id to a.id
            partnerLinkRepository.save(PartnerLink(userAId = userAId, userBId = userBId))
        }
    }
}
