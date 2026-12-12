package com.babytrack.devauth

import com.babytrack.auth.AuthResponse
import com.babytrack.auth.UserDto
import jakarta.validation.Valid
import jakarta.validation.constraints.Pattern
import org.springframework.context.annotation.Profile
import org.springframework.http.ResponseEntity
import org.springframework.web.bind.annotation.PostMapping
import org.springframework.web.bind.annotation.RequestBody
import org.springframework.web.bind.annotation.RequestMapping
import org.springframework.web.bind.annotation.RestController

data class DevLoginRequest(
    @field:Pattern(regexp = "A|B") val account: String,
    val reset: Boolean = false,
)

/**
 * E2E test login. Dev profile only: without the bean the URL falls through to 404, although the
 * whole /api/auth path is public (SecurityConfig). DevAuthAbsentTest guards this.
 */
@RestController
@RequestMapping("/api/auth")
// Never with prod, even if both profiles are active (dev,prod would otherwise run on Cloud SQL)
@Profile("dev & !prod")
class DevAuthController(private val devLoginService: DevLoginService) {

    @PostMapping("/dev-login")
    fun devLogin(@Valid @RequestBody request: DevLoginRequest): ResponseEntity<AuthResponse> {
        val result = devLoginService.login(request.account, request.reset)
        val user = result.user
        return ResponseEntity.ok(
            AuthResponse(
                token = result.token,
                user = UserDto(id = user.id, email = user.email, displayName = user.displayName),
            ),
        )
    }
}
