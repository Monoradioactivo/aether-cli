import com.nimbusds.jose.JWSVerifier;
import com.nimbusds.jose.crypto.RSASSAVerifier;
import com.nimbusds.jwt.SignedJWT;

import java.nio.file.Files;
import java.nio.file.Path;
import java.security.KeyFactory;
import java.security.PublicKey;
import java.security.interfaces.RSAPublicKey;
import java.security.spec.X509EncodedKeySpec;
import java.util.Base64;
import java.util.Map;

public class ProbeAndroidVerifier {
    static PublicKey parsePublicKey(String stringPublicKey) throws Exception {
        stringPublicKey = stringPublicKey
                .replace("-----BEGIN PUBLIC KEY-----", "")
                .replace("-----END PUBLIC KEY-----", "")
                .replace("\n", "");
        byte[] byteKey = Base64.getDecoder().decode(stringPublicKey);
        return KeyFactory.getInstance("RSA").generatePublic(new X509EncodedKeySpec(byteKey));
    }

    static Map<String, Object> verifyAndDecodeJWT(String jwt, PublicKey publicKey) {
        try {
            SignedJWT signedJWT = SignedJWT.parse(jwt);
            JWSVerifier verifier = new RSASSAVerifier((RSAPublicKey) publicKey);
            if (signedJWT.verify(verifier)) {
                return signedJWT.getJWTClaimsSet().getClaims();
            }
            return null;
        } catch (Exception ex) {
            System.out.println("    exception: " + ex.getClass().getSimpleName() + ": " + ex.getMessage());
            return null;
        }
    }

    public static void main(String[] args) throws Exception {
        Path dir = Path.of(args[0]);
        String contentHash = Files.readString(dir.resolve("content-hash.txt")).trim();
        PublicKey key = parsePublicKey(Files.readString(dir.resolve("rsa-public.pem")));
        for (String line : Files.readAllLines(dir.resolve("tokens.tsv"))) {
            if (line.isBlank()) continue;
            String name = line.substring(0, line.indexOf('\t'));
            String token = line.substring(line.indexOf('\t') + 1);
            Map<String, Object> claims = verifyAndDecodeJWT(token, key);
            String verdict;
            if (claims == null) {
                verdict = "REJECTED";
            } else {
                Object hash = claims.get("contentHash");
                verdict = contentHash.equals(hash) ? "ACCEPTED" : "REJECTED";
            }
            System.out.println(name + ": " + verdict);
        }
    }
}
